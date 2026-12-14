import type { MicrosandboxSettings, MicrosandboxState, MicrosandboxStatus } from "@openbot/contracts/microsandbox";
import type { AppTextKey } from "@openbot/i18n";
import {
  Button,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  SettingsSection,
  SwitchField,
} from "@openbot/ui";
import { createSignal, onSettled, Show } from "solid-js";
import { useI18n } from "../../i18n-context";
import { microsandboxPort } from "./microsandbox-port";

const STATE_LABEL = {
  running: "settings.microsandbox.state.running",
  stopped: "settings.microsandbox.state.stopped",
  missing: "settings.microsandbox.state.missing",
  unsupported: "settings.microsandbox.state.unsupported",
  unavailable: "settings.microsandbox.state.unavailable",
} as const satisfies Record<MicrosandboxState, AppTextKey>;

function sameSettings(left: MicrosandboxSettings | null, right: MicrosandboxSettings | null): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function SettingsMicrosandboxTab() {
  const i18n = useI18n();
  const [status, setStatus] = createSignal<MicrosandboxStatus | null>(null);
  const [draft, setDraft] = createSignal<MicrosandboxSettings | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);

  const settings = () => draft() ?? status()?.settings ?? null;
  const stateText = () => {
    const current = status();
    return current ? i18n.t(STATE_LABEL[current.state]) : "";
  };

  onSettled(() => {
    let active = true;
    const unsubscribe = microsandboxPort().onStatus((next) => {
      if (!active) return;
      setStatus(next);
      setDraft(null);
    });
    microsandboxPort()
      .getStatus()
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      unsubscribe();
    };
  });

  function updateDraft(change: Partial<MicrosandboxSettings>): void {
    const current = settings();
    if (current) setDraft({ ...current, ...change });
  }

  async function save(next: MicrosandboxSettings): Promise<void> {
    setDraft(next);
    setBusy(true);
    try {
      const saved = await microsandboxPort().setSettings(next);
      setStatus(saved);
      setDraft(null);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function patch(change: Partial<MicrosandboxSettings>): void {
    const current = settings();
    if (current) void save({ ...current, ...change });
  }

  function saveDraft(): void {
    const next = draft();
    if (!next) return;
    if (sameSettings(next, status()?.settings ?? null)) {
      setDraft(null);
      return;
    }
    void save(next);
  }

  async function run(action: "start" | "stop"): Promise<void> {
    setBusy(true);
    try {
      const next = await microsandboxPort()[action]();
      setStatus(next);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  function numberPatch(field: "cpus" | "memoryMb", raw: string): void {
    const value = Number(raw);
    if (Number.isInteger(value)) patch({ [field]: value });
  }

  function mountsPatch(raw: string): void {
    patch({
      mounts: raw
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
    });
  }

  return (
    <Show
      when={status()}
      fallback={
        <SettingsSection title={i18n.t("settings.microsandbox.title")}>
          <ItemGroup class="settings-modal-card">
            <Item class="settings-modal-row">
              <ItemContent>
                <ItemTitle>{i18n.t("settings.microsandbox.loadFailed")}</ItemTitle>
              </ItemContent>
            </Item>
          </ItemGroup>
        </SettingsSection>
      }
    >
      {(current) => (
        <>
          <SettingsSection title={i18n.t("settings.microsandbox.title")}>
            <ItemGroup class="settings-modal-card">
              <SwitchField
                data-settings-row="settings.microsandbox.enabled.title"
                checked={settings()?.enabled ?? false}
                disabled={busy()}
                onChange={(enabled) => patch({ enabled })}
                label={i18n.t("settings.microsandbox.enabled.title")}
                description={i18n.t("settings.microsandbox.enabled.description")}
              />
              <Item data-settings-row="settings.microsandbox.status.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.status.title")}</ItemTitle>
                  <ItemDescription>
                    {stateText()}
                    {current().msbVersion ? ` · ${current().msbVersion}` : ""}
                  </ItemDescription>
                  <Show when={current().runningImage}>{(image) => <ItemDescription>{image()}</ItemDescription>}</Show>
                  <Show when={current().error}>{(error) => <ItemDescription>{error()}</ItemDescription>}</Show>
                </ItemContent>
                <ItemActions>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy() || !current().supported || !settings()?.enabled}
                    onClick={() => void run("start")}
                  >
                    {i18n.t("settings.microsandbox.start")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy() || !current().supported}
                    onClick={() => void run("stop")}
                  >
                    {i18n.t("settings.microsandbox.stop")}
                  </Button>
                </ItemActions>
              </Item>
              <Show when={current().pendingRestart}>
                <Item data-settings-row="settings.microsandbox.pendingRestart.title" class="settings-modal-row">
                  <ItemContent>
                    <ItemTitle>{i18n.t("settings.microsandbox.pendingRestart.title")}</ItemTitle>
                    <ItemDescription>{i18n.t("settings.microsandbox.pendingRestart.description")}</ItemDescription>
                  </ItemContent>
                </Item>
              </Show>
              <Show when={failed()}>
                <Item class="settings-modal-row">
                  <ItemContent>
                    <ItemDescription>{i18n.t("settings.microsandbox.saveFailed")}</ItemDescription>
                  </ItemContent>
                </Item>
              </Show>
            </ItemGroup>
          </SettingsSection>

          <SettingsSection title={i18n.t("settings.microsandbox.configuration.title")}>
            <ItemGroup class="settings-modal-card">
              <Item data-settings-row="settings.microsandbox.sandbox.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.sandbox.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.microsandbox.sandbox.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    value={settings()?.sandbox ?? ""}
                    disabled={busy()}
                    onValueChange={(sandbox) => updateDraft({ sandbox })}
                    onBlur={saveDraft}
                  />
                </ItemActions>
              </Item>
              <Item data-settings-row="settings.microsandbox.image.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.image.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.microsandbox.image.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    value={settings()?.image ?? ""}
                    disabled={busy()}
                    onValueChange={(image) => updateDraft({ image })}
                    onBlur={saveDraft}
                  />
                </ItemActions>
              </Item>
              <Item data-settings-row="settings.microsandbox.cpus.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.cpus.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.microsandbox.cpus.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    type="number"
                    value={String(settings()?.cpus ?? "")}
                    disabled={busy()}
                    onValueChange={(cpus) => updateDraft({ cpus: Number(cpus) })}
                    onBlur={(event) => numberPatch("cpus", event.currentTarget.value)}
                  />
                </ItemActions>
              </Item>
              <Item data-settings-row="settings.microsandbox.memory.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.memory.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.microsandbox.memory.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    type="number"
                    value={String(settings()?.memoryMb ?? "")}
                    disabled={busy()}
                    onValueChange={(memoryMb) => updateDraft({ memoryMb: Number(memoryMb) })}
                    onBlur={(event) => numberPatch("memoryMb", event.currentTarget.value)}
                  />
                </ItemActions>
              </Item>
              <Item data-settings-row="settings.microsandbox.proxy.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.proxy.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.microsandbox.proxy.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    value={settings()?.proxy ?? ""}
                    disabled={busy()}
                    onValueChange={(proxy) => updateDraft({ proxy: proxy.trim() || null })}
                    onBlur={saveDraft}
                  />
                </ItemActions>
              </Item>
              <Item data-settings-row="settings.microsandbox.network.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.network.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.microsandbox.network.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    value={settings()?.network ?? ""}
                    disabled={busy()}
                    onValueChange={(network) => updateDraft({ network })}
                    onBlur={saveDraft}
                  />
                </ItemActions>
              </Item>
              <Item data-settings-row="settings.microsandbox.msbPath.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.msbPath.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.microsandbox.msbPath.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    value={settings()?.msbPath ?? ""}
                    disabled={busy()}
                    onValueChange={(msbPath) => updateDraft({ msbPath })}
                    onBlur={saveDraft}
                  />
                </ItemActions>
              </Item>
              <Item data-settings-row="settings.microsandbox.mounts.title" class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{i18n.t("settings.microsandbox.mounts.title")}</ItemTitle>
                  <ItemDescription>{i18n.t("settings.microsandbox.mounts.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Input
                    value={settings()?.mounts.join(",") ?? ""}
                    disabled={busy()}
                    onValueChange={(mounts) =>
                      updateDraft({
                        mounts: mounts
                          .split(",")
                          .map((entry) => entry.trim())
                          .filter(Boolean),
                      })
                    }
                    onBlur={(event) => mountsPatch(event.currentTarget.value)}
                  />
                </ItemActions>
              </Item>
            </ItemGroup>
          </SettingsSection>
        </>
      )}
    </Show>
  );
}
