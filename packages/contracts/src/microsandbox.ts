import { isBoolean, isDynamicRecord } from "./runtime-values";

export const MICROSANDBOX_DEFAULT_IMAGE = "docker.m.daocloud.io/library/node:22-slim";
export const MICROSANDBOX_DEFAULT_SANDBOX = "openbot-msb";
export const MICROSANDBOX_DEFAULT_CPUS = 2;
export const MICROSANDBOX_DEFAULT_MEMORY_MB = 2048;
export const MICROSANDBOX_DEFAULT_NETWORK = "public,private";

export const MICROSANDBOX_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,62}$/u;
export const MICROSANDBOX_MOUNT_PATTERN = /^[^:\s]+:[^:\s]+(?::[a-z,]+)?$/u;

export interface MicrosandboxSettings {
  readonly enabled: boolean;
  readonly sandbox: string;
  readonly image: string;
  readonly cpus: number;
  readonly memoryMb: number;
  readonly mounts: readonly string[];
  readonly proxy: string | null;
  readonly network: string;
  readonly msbPath: string;
}

export type MicrosandboxState = "running" | "stopped" | "missing" | "unsupported" | "unavailable";

const MICROSANDBOX_STATES: ReadonlySet<string> = new Set<MicrosandboxState>([
  "running",
  "stopped",
  "missing",
  "unsupported",
  "unavailable",
]);

export interface MicrosandboxStatus {
  readonly supported: boolean;
  readonly settings: MicrosandboxSettings;
  readonly state: MicrosandboxState;
  readonly msbVersion: string | null;
  readonly runningImage: string | null;
  readonly runningCpus: number | null;
  readonly runningMemoryMb: number | null;
  readonly sandboxCreatedAt: string | null;
  readonly pendingRestart: boolean;
  readonly error: string | null;
}

export function isMicrosandboxMount(value: unknown): value is string {
  return typeof value === "string" && MICROSANDBOX_MOUNT_PATTERN.test(value);
}

export function isMicrosandboxCpus(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 64;
}

export function isMicrosandboxMemoryMb(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 256 && value <= 65_536;
}

export function isMicrosandboxSettings(value: unknown): value is MicrosandboxSettings {
  if (!isDynamicRecord(value)) return false;
  const mounts = value.mounts;
  return (
    isBoolean(value.enabled) &&
    typeof value.sandbox === "string" &&
    MICROSANDBOX_NAME_PATTERN.test(value.sandbox) &&
    typeof value.image === "string" &&
    value.image.trim().length > 0 &&
    isMicrosandboxCpus(value.cpus) &&
    isMicrosandboxMemoryMb(value.memoryMb) &&
    Array.isArray(mounts) &&
    mounts.every(isMicrosandboxMount) &&
    (value.proxy === null || (typeof value.proxy === "string" && value.proxy.trim() === value.proxy)) &&
    typeof value.network === "string" &&
    value.network.trim().length > 0 &&
    typeof value.msbPath === "string" &&
    value.msbPath.trim().startsWith("/")
  );
}

export function isMicrosandboxStatus(value: unknown): value is MicrosandboxStatus {
  if (!isDynamicRecord(value)) return false;
  return (
    isBoolean(value.supported) &&
    isMicrosandboxSettings(value.settings) &&
    typeof value.state === "string" &&
    MICROSANDBOX_STATES.has(value.state) &&
    (value.msbVersion === null || typeof value.msbVersion === "string") &&
    (value.runningImage === null || typeof value.runningImage === "string") &&
    (value.runningCpus === null || typeof value.runningCpus === "number") &&
    (value.runningMemoryMb === null || typeof value.runningMemoryMb === "number") &&
    (value.sandboxCreatedAt === null || typeof value.sandboxCreatedAt === "string") &&
    isBoolean(value.pendingRestart) &&
    (value.error === null || typeof value.error === "string")
  );
}
