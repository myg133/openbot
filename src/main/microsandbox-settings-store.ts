import { homedir } from "node:os";
import {
  isMicrosandboxSettings,
  MICROSANDBOX_DEFAULT_CPUS,
  MICROSANDBOX_DEFAULT_IMAGE,
  MICROSANDBOX_DEFAULT_MEMORY_MB,
  MICROSANDBOX_DEFAULT_NETWORK,
  MICROSANDBOX_DEFAULT_SANDBOX,
  type MicrosandboxSettings,
} from "@openbot/contracts/microsandbox";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { PreferenceStore } from "./preference-file";

export type MicrosandboxSettingsStore = PreferenceStore<MicrosandboxSettings>;

export function microsandboxSettingsFromEnvironment(env: NodeJS.ProcessEnv = process.env): MicrosandboxSettings {
  const home = homedir();
  const sandbox = env.OPENBOT_MSB_SANDBOX?.trim();
  const mounts = (env.OPENBOT_MSB_MOUNTS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return {
    enabled: sandbox !== undefined && sandbox.length > 0,
    sandbox: sandbox && sandbox.length > 0 ? sandbox : MICROSANDBOX_DEFAULT_SANDBOX,
    image: env.OPENBOT_MSB_IMAGE?.trim() || MICROSANDBOX_DEFAULT_IMAGE,
    cpus: Number(env.OPENBOT_MSB_CPUS ?? MICROSANDBOX_DEFAULT_CPUS),
    memoryMb: Number(env.OPENBOT_MSB_MEMORY ?? MICROSANDBOX_DEFAULT_MEMORY_MB),
    mounts: mounts.length > 0 ? mounts : [`${home}:${home}:ro`],
    proxy: env.OPENBOT_MSB_PROXY?.trim() || null,
    network: env.OPENBOT_MSB_NET?.trim() || MICROSANDBOX_DEFAULT_NETWORK,
    msbPath: env.OPENBOT_MSB_MSB_PATH?.trim() || `${home}/.microsandbox/bin/msb`,
  };
}

export function createMicrosandboxSettingsStore(
  path: string,
  defaults: MicrosandboxSettings,
): MicrosandboxSettingsStore {
  return new PreferenceStore({
    path,
    defaultValue: defaults,
    decode: (parsed) =>
      isDynamicRecord(parsed) && parsed.version === 1 && isMicrosandboxSettings(parsed) ? parsed : null,
  });
}
