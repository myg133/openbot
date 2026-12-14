import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export interface MicrosandboxPort {
  getStatus: OpenBotDesktopApi["microsandbox"]["getStatus"];
  setSettings: OpenBotDesktopApi["microsandbox"]["setSettings"];
  start: OpenBotDesktopApi["microsandbox"]["start"];
  stop: OpenBotDesktopApi["microsandbox"]["stop"];
  onStatus: OpenBotDesktopApi["microsandbox"]["onStatus"];
}

export function microsandboxPort(): MicrosandboxPort {
  return window.openbot.microsandbox;
}
