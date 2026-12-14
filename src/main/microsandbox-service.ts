import type { MicrosandboxSettings, MicrosandboxState, MicrosandboxStatus } from "@openbot/contracts/microsandbox";
import { Effect } from "effect";
import type { ProcessLaunch } from "../backend/process-launch";
import {
  inspectMicrosandbox,
  type MicrosandboxInspect,
  MicrosandboxLauncher,
  microsandboxBinaryReady,
  microsandboxVersion,
} from "./microsandbox-launcher";
import type { MicrosandboxSettingsStore } from "./microsandbox-settings-store";

export interface MicrosandboxServiceOptions {
  readonly store: MicrosandboxSettingsStore;
  readonly platform: NodeJS.Platform;
  readonly launchActive: boolean;
}

type StatusListener = (status: MicrosandboxStatus) => void;

function launcherOptions(settings: MicrosandboxSettings) {
  return {
    sandbox: settings.sandbox,
    image: settings.image,
    msbPath: settings.msbPath,
    mounts: settings.mounts,
    network: settings.network,
    cpus: settings.cpus,
    memoryMb: settings.memoryMb,
    ...(settings.proxy === null ? {} : { proxy: settings.proxy }),
  };
}

function runtimeDiffers(settings: MicrosandboxSettings, inspect: MicrosandboxInspect): boolean {
  return (
    (inspect.image !== null && inspect.image !== settings.image) ||
    (inspect.cpus !== null && inspect.cpus !== settings.cpus) ||
    (inspect.memoryMb !== null && inspect.memoryMb !== settings.memoryMb)
  );
}

function unavailableStatus(settings: MicrosandboxSettings, launchActive: boolean): MicrosandboxStatus {
  return {
    supported: true,
    settings,
    state: "unavailable",
    msbVersion: null,
    runningImage: null,
    runningCpus: null,
    runningMemoryMb: null,
    sandboxCreatedAt: null,
    pendingRestart: settings.enabled !== launchActive,
    error: null,
  };
}

export class MicrosandboxService {
  readonly #store: MicrosandboxSettingsStore;
  readonly #platform: NodeJS.Platform;
  readonly #launchActive: boolean;
  readonly #listeners = new Set<StatusListener>();
  #launcher: MicrosandboxLauncher | null = null;
  #version: string | null = null;
  #versionPath: string | null = null;
  #lastError: string | null = null;

  constructor({ store, platform, launchActive }: MicrosandboxServiceOptions) {
    this.#store = store;
    this.#platform = platform;
    this.#launchActive = launchActive;
  }

  readonly launch: ProcessLaunch = (input) => this.#launcherFor(this.#store.get()).launch(input);

  subscribe(listener: StatusListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  status(): MicrosandboxStatus {
    const settings = this.#store.get();
    if (this.#platform !== "linux") {
      return {
        supported: false,
        settings,
        state: "unsupported",
        msbVersion: null,
        runningImage: null,
        runningCpus: null,
        runningMemoryMb: null,
        sandboxCreatedAt: null,
        pendingRestart: false,
        error: null,
      };
    }
    if (!microsandboxBinaryReady(settings.msbPath)) return unavailableStatus(settings, this.#launchActive);
    const inspect = inspectMicrosandbox(settings.msbPath, settings.sandbox);
    const state: MicrosandboxState =
      inspect.state === "missing" ? "missing" : inspect.state === "running" ? "running" : "stopped";
    return {
      supported: true,
      settings,
      state,
      msbVersion: this.#versionOf(settings.msbPath),
      runningImage: inspect.image,
      runningCpus: inspect.cpus,
      runningMemoryMb: inspect.memoryMb,
      sandboxCreatedAt: inspect.createdAt,
      pendingRestart:
        settings.enabled !== this.#launchActive || (state === "running" && runtimeDiffers(settings, inspect)),
      error: this.#lastError ?? inspect.error,
    };
  }

  start(): MicrosandboxStatus {
    const settings = this.#store.get();
    if (this.#platform !== "linux" || !settings.enabled) return this.status();
    try {
      this.#launcherFor(settings).ensure();
      this.#lastError = null;
    } catch (error) {
      this.#lastError = error instanceof Error ? error.message : String(error);
    }
    return this.#publish();
  }

  readonly stop = Effect.fn("MicrosandboxService.stop")(function* (this: MicrosandboxService) {
    const launcher = this.#launcher;
    if (launcher) yield* Effect.promise(() => launcher.stopSandbox());
    this.#lastError = null;
    return this.#publish();
  }).bind(this);

  readonly setSettings = Effect.fn("MicrosandboxService.setSettings")(function* (
    this: MicrosandboxService,
    next: MicrosandboxSettings,
  ) {
    const previous = this.#store.get();
    const saved = yield* this.#store.update(() => next);
    if (JSON.stringify(previous) !== JSON.stringify(saved)) {
      yield* Effect.promise(() => this.#discardLauncher());
    }
    this.#lastError = null;
    return this.#publish();
  }).bind(this);

  readonly dispose = Effect.fn("MicrosandboxService.dispose")(function* (this: MicrosandboxService) {
    const launcher = this.#launcher;
    this.#launcher = null;
    if (launcher) yield* Effect.promise(() => launcher.stop());
  }).bind(this);

  #launcherFor(settings: MicrosandboxSettings): MicrosandboxLauncher {
    this.#launcher ??= new MicrosandboxLauncher(launcherOptions(settings));
    return this.#launcher;
  }

  async #discardLauncher(): Promise<void> {
    const launcher = this.#launcher;
    this.#launcher = null;
    if (launcher) await launcher.stopSandbox();
  }

  #versionOf(msbPath: string): string | null {
    if (this.#versionPath !== msbPath) {
      this.#versionPath = msbPath;
      this.#version = microsandboxVersion(msbPath);
    }
    return this.#version;
  }

  #publish(): MicrosandboxStatus {
    const status = this.status();
    for (const listener of this.#listeners) listener(status);
    return status;
  }
}
