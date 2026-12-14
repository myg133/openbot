import { isMicrosandboxStatus, type MicrosandboxStatus } from "@openbot/contracts/microsandbox";

export function decodeMicrosandboxStatus(value: unknown): MicrosandboxStatus {
  if (isMicrosandboxStatus(value)) return value;
  throw new Error("Invalid microsandbox status.");
}
