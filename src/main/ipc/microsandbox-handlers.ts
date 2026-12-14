import { isMicrosandboxSettings } from "@openbot/contracts/microsandbox";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { MicrosandboxService } from "../microsandbox-service";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface MicrosandboxIpcDependencies {
  microsandbox: Pick<MicrosandboxService, "status" | "setSettings" | "start" | "stop">;
}

export function microsandboxIpcHandlers({
  microsandbox,
}: MicrosandboxIpcDependencies): Pick<IpcGroupHandlers, "microsandbox"> {
  return {
    microsandbox: {
      getStatus: handler(() => microsandbox.status()),
      setSettings: payloadHandler(
        (value: unknown) => {
          if (isMicrosandboxSettings(value)) return value;
          throw new Error("Invalid microsandbox settings.");
        },
        (settings) => runCauseEffect(microsandbox.setSettings(settings)),
      ),
      start: handler(() => microsandbox.start()),
      stop: handler(() => runCauseEffect(microsandbox.stop())),
    },
  };
}
