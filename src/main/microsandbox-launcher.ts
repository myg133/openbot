import { execFile, execFileSync, spawn } from "node:child_process";
import { accessSync, chmodSync, constants } from "node:fs";
import { homedir } from "node:os";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import type { LaunchedProcess, ProcessLaunch, ProcessLaunchOptions } from "../backend/process-launch";

const logger = createOpenBotLogger("microsandbox-launcher");

/**
 * Runs provider CLI processes inside a microsandbox microVM.
 *
 * The guest sees the host home directory at the same path (read-only by default),
 * with a few writable subdirectories mounted on top. Provider CLIs therefore keep
 * their absolute paths and the launcher can pass `cwd` through unchanged.
 */
export interface MicrosandboxLauncherOptions {
  readonly sandbox: string;
  readonly image: string;
  readonly msbPath: string;
  readonly mounts: readonly string[];
  readonly proxy?: string;
  readonly network: string;
  readonly cpus: number;
  readonly memoryMb: number;
}

/** Host-only variables that confuse a guest process if passed through. */
const HOST_ONLY_ENV = new Set([
  "PATH",
  "HOME",
  "PWD",
  "OLDPWD",
  "SHELL",
  "SHLVL",
  "LD_LIBRARY_PATH",
  "LD_PRELOAD",
  "NODE_OPTIONS",
  "XDG_RUNTIME_DIR",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "DBUS_SESSION_BUS_ADDRESS",
]);

function guestPathArguments(): string[] {
  const parts = [
    `${homedir()}/.bun/bin`,
    process.env.PATH,
    "/usr/local/sbin",
    "/usr/local/bin",
    "/usr/sbin",
    "/usr/bin",
    "/sbin",
    "/bin",
  ];
  const seen = new Set<string>();
  const path = parts
    .flatMap((part) => (part ?? "").split(":"))
    .filter((part) => part.length > 0 && !seen.has(part) && seen.add(part))
    .join(":");
  return ["-e", `PATH=${path}`];
}

function environmentArguments(env: Readonly<Record<string, string | undefined>>): string[] {
  const args: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || HOST_ONLY_ENV.has(key)) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    args.push("-e", `${key}=${value}`);
  }
  return args;
}

export class MicrosandboxLauncher {
  readonly #options: MicrosandboxLauncherOptions;
  readonly #guestHome: string;
  #ready = false;
  /** Set once this process created or started the sandbox. */
  #engaged = false;

  constructor(options: MicrosandboxLauncherOptions) {
    this.#options = options;
    this.#guestHome = homedir();
  }

  /** Creates the sandbox once; later calls are free. */
  ensure(): void {
    if (this.#ready) return;
    const { msbPath, sandbox } = this.#options;
    let exists = true;
    try {
      execFileSync(msbPath, ["inspect", sandbox], { stdio: "ignore", timeout: 15_000 });
    } catch {
      // Sandbox does not exist yet (or the runtime is not running); create it.
      exists = false;
    }
    if (exists) {
      this.#startIfStopped(sandbox);
      logger.info(`[microsandbox-launcher] sandbox ${sandbox} is ready`);
    }
    if (!exists) {
      const args = [
        "create",
        "--name",
        sandbox,
        "--cpus",
        String(this.#options.cpus),
        "--memory",
        `${this.#options.memoryMb}M`,
      ];
      for (const mount of this.#options.mounts) args.push("--mount-dir", mount);
      if (this.#options.proxy) args.push("--proxy", this.#options.proxy);
      args.push("--net", this.#options.network);
      args.push(this.#options.image);
      execFileSync(msbPath, args, { stdio: "ignore", timeout: 180_000 });
      logger.info(`[microsandbox-launcher] created sandbox ${sandbox}`);
    }
    this.#ensureGuestBun();
    this.#ready = true;
    this.#engaged = true;
  }

  /**
   * Stops the sandbox on host shutdown so the microVM does not outlive OpenBot.
   *
   * The sandbox itself is kept on disk; `ensure` starts it again next launch.
   * Only the sandbox this process touched is stopped, and a failure is logged
   * rather than thrown, so shutdown is never blocked by the VM.
   */
  async stop(): Promise<void> {
    if (!this.#engaged) return;
    this.#engaged = false;
    await this.stopSandbox();
  }

  get engaged(): boolean {
    return this.#engaged;
  }

  async stopSandbox(): Promise<void> {
    const { msbPath, sandbox } = this.#options;
    try {
      await new Promise<void>((resolve, reject) => {
        execFile(msbPath, ["stop", sandbox], { timeout: 8_000 }, (error) => (error ? reject(error) : resolve()));
      });
      logger.info(`[microsandbox-launcher] stopped sandbox ${sandbox}`);
    } catch (error) {
      logger.warn(`[microsandbox-launcher] sandbox ${sandbox} did not stop:`, toLogValue(error));
    }
  }

  /** A sandbox survives a host reboot as stopped; start it before exec. */
  #startIfStopped(sandbox: string): void {
    const { msbPath } = this.#options;
    try {
      const output = execFileSync(msbPath, ["inspect", "--format", "json", sandbox], {
        encoding: "utf8",
        timeout: 15_000,
      });
      // biome-ignore lint/nursery/noUnsafeTypeAssertion: msb inspect --format json returns a status field.
      const status = (JSON.parse(output) as { status?: string }).status;
      if (status && status !== "Running") {
        execFileSync(msbPath, ["start", sandbox], { stdio: "ignore", timeout: 120_000 });
        logger.info(`[microsandbox-launcher] started sandbox ${sandbox}`);
      }
    } catch {
      // Inspect or start failed; the following exec reports the real error.
    }
  }

  /** virtiofs bind mounts are noexec, so give the guest its own bun copy. */
  #ensureGuestBun(): void {
    const { msbPath, sandbox } = this.#options;
    const bun = `${this.#guestHome}/.bun/bin/bun`;
    try {
      execFileSync(
        msbPath,
        [
          "exec",
          "--no-stdin",
          sandbox,
          "--",
          "sh",
          "-c",
          `[ -x /usr/local/bin/bun ] || { cp '${bun}' /usr/local/bin/bun && chmod 755 /usr/local/bin/bun; }`,
        ],
        { stdio: "ignore", timeout: 60_000 },
      );
    } catch {
      // No host bun to copy, or the guest rejected it.
    }
  }

  readonly launch: ProcessLaunch = (input: ProcessLaunchOptions): LaunchedProcess => {
    this.ensure();
    // Provider runtimes downloaded by OpenBot can land without the executable
    // bit on Linux. Fix that before the guest tries to run them.
    try {
      chmodSync(input.command, 0o755);
    } catch {
      // Not a file we can chmod: system binary, missing path, and so on.
    }
    logger.info(`[microsandbox-launcher] exec ${input.command} cwd=${input.cwd ?? this.#guestHome}`);
    const args = [
      "exec",
      "--stream",
      this.#options.sandbox,
      "-w",
      input.cwd ?? this.#guestHome,
      "-e",
      `HOME=${this.#guestHome}`,
      ...guestPathArguments(),
      ...environmentArguments(input.env),
      "--",
      input.command,
      ...input.args,
    ];
    const child = spawn(this.#options.msbPath, args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      detached: true,
      env: { ...process.env, HOME: process.env.HOME ?? this.#guestHome },
    });
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: ProcessLaunch and ChildProcess share the Node stream ABI.
    return child as unknown as LaunchedProcess;
  };
}

function envFlag(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** Builds a launcher from environment variables; undefined disables the feature. */
export function microsandboxLauncherFromEnvironment(): MicrosandboxLauncher | null {
  const sandbox = envFlag("OPENBOT_MSB_SANDBOX");
  if (!sandbox) return null;
  const home = homedir();
  const mounts = (envFlag("OPENBOT_MSB_MOUNTS") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return new MicrosandboxLauncher({
    sandbox,
    image: envFlag("OPENBOT_MSB_IMAGE") ?? "docker.m.daocloud.io/library/node:22-slim",
    msbPath: envFlag("OPENBOT_MSB_MSB_PATH") ?? `${home}/.microsandbox/bin/msb`,
    mounts: mounts.length > 0 ? mounts : [`${home}:${home}:ro`],
    proxy: envFlag("OPENBOT_MSB_PROXY"),
    network: envFlag("OPENBOT_MSB_NET") ?? "public,private",
    cpus: Number(envFlag("OPENBOT_MSB_CPUS") ?? "2"),
    memoryMb: Number(envFlag("OPENBOT_MSB_MEMORY") ?? "2048"),
  });
}

export type MicrosandboxInspectState = "running" | "stopped" | "missing";

export interface MicrosandboxInspect {
  readonly state: MicrosandboxInspectState;
  readonly image: string | null;
  readonly cpus: number | null;
  readonly memoryMb: number | null;
  readonly createdAt: string | null;
  readonly mounts: readonly string[];
  readonly error: string | null;
}

const MISSING_INSPECT: MicrosandboxInspect = {
  state: "missing",
  image: null,
  cpus: null,
  memoryMb: null,
  createdAt: null,
  mounts: [],
  error: null,
};

function inspectFailure(error: unknown): MicrosandboxInspect {
  const message = error instanceof Error ? error.message : String(error);
  return { ...MISSING_INSPECT, error: message.slice(0, 500) };
}

export function microsandboxBinaryReady(msbPath: string): boolean {
  try {
    accessSync(msbPath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function microsandboxVersion(msbPath: string): string | null {
  try {
    const output = execFileSync(msbPath, ["--version"], { encoding: "utf8", timeout: 10_000 }).trim();
    return output.length > 0 ? output : null;
  } catch {
    return null;
  }
}

export function inspectMicrosandbox(msbPath: string, sandbox: string): MicrosandboxInspect {
  try {
    const output = execFileSync(msbPath, ["inspect", "--format", "json", sandbox], {
      encoding: "utf8",
      timeout: 15_000,
    });
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: msb inspect --format json returns a documented object.
    const parsed = JSON.parse(output) as unknown;
    if (!isDynamicRecord(parsed)) return MISSING_INSPECT;
    const config = isDynamicRecord(parsed.config) ? parsed.config : {};
    const imageConfig = isDynamicRecord(config.image) ? config.image : {};
    const oci = isDynamicRecord(imageConfig.Oci) ? imageConfig.Oci : {};
    const resources = isDynamicRecord(config.resources) ? config.resources : {};
    const mounts = Array.isArray(config.mounts)
      ? config.mounts.flatMap((mount) => {
          if (!isDynamicRecord(mount) || typeof mount.host !== "string" || typeof mount.guest !== "string") return [];
          const options = isDynamicRecord(mount.options) ? mount.options : {};
          return [`${mount.host}:${mount.guest}${options.readonly === true ? ":ro" : ""}`];
        })
      : [];
    return {
      state: parsed.status === "Running" ? "running" : "stopped",
      image: typeof oci.reference === "string" ? oci.reference : null,
      cpus: typeof resources.cpus === "number" ? resources.cpus : null,
      memoryMb: typeof resources.memory_mib === "number" ? resources.memory_mib : null,
      createdAt: typeof parsed.created_at === "string" ? parsed.created_at : null,
      mounts,
      error: null,
    };
  } catch (error) {
    return inspectFailure(error);
  }
}
