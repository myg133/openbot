# OpenBot + microsandbox

Provider CLI 进程跑在 microsandbox microVM 里，OpenBot 的桌面/控制面仍在本机。

## 架构

```
OpenBot (Electron main, host)
  └─ ProcessLaunch
       └─ msb exec --stream openbot-msb -w <cwd> -e ... -- <provider CLI>
            └─ microVM (node:22-slim)
                 ├─ /home/myg133        ← host home, read-only
                 ├─ /home/myg133/.pi    ← read-write
                 ├─ /home/myg133/.config/OpenBot ← read-write
                 ├─ /home/myg133/Projects ← read-write
                 └─ /home/myg133/.bun   ← read-only
```

宿主和 guest 使用相同绝对路径，所以 `cwd` 和环境变量不需要转换。

## 改动

| 文件 | 改动 |
| --- | --- |
| `src/main/microsandbox-launcher.ts` | 新增。实现 `ProcessLaunch`，spawn `msb exec --stream`，惰性创建 sandbox；提供 `inspect`、版本和停止查询。 |
| `src/main/application-services.ts` | Linux 上构造 `MicrosandboxService`，按设置决定是否注入 launcher，并传给 `ProviderRuntimeManager` 和 `AgentService`。 |
| `src/main/microsandbox-settings-store.ts` | 新增。设置持久化到 `userData/openbot-microsandbox-v1.json`。 |
| `src/main/microsandbox-service.ts` | 新增。设置读写、`msb inspect` 状态查询、启停、状态事件。 |
| `src/main/ipc/microsandbox-handlers.ts` | 新增。`getStatus`、`setSettings`、`start`、`stop`。 |
| `src/main/renderer-forwarders.ts` | 新增。把状态事件广播到所有窗口。 |
| `packages/contracts/src/microsandbox.ts` | 新增。`MicrosandboxSettings`、`MicrosandboxStatus` 与守卫。 |
| `packages/contracts/src/ipc-endpoints.ts` | 新增 `microsandbox` 组。 |
| `src/preload/microsandbox-decoding.ts` | 新增。状态解码器。 |
| `src/preload/index.ts` | `bridgeGroup(IPC_ENDPOINTS.microsandbox, …)`。 |
| `src/renderer/src/features/settings/SettingsMicrosandboxTab.tsx` | 新增。Linux 设置页，读写设置并启停 VM。 |
| `src/backend/pi-rpc.ts` | `PiRpc.start` 接受可选 `launchProcess`；走 launcher 时不再设置进程组。 |
| `src/backend/pi-client.ts` | `PiProviderOptions.launchProcess`，`#spawn` 传给 `PiRpc`。 |
| `src/backend/provider-drivers.ts` | `piClient` 把 `context.launchProcess` 传下去。 |
| `app/start-openbot-msb.sh` | 启动脚本，设置 `OPENBOT_MSB_*` 并运行构建产物。 |

Codex、Claude、ACP、Grok 原本就支持 `launchProcess`，注入后自动生效。pi 是唯一需要补的链路。

## 设置页

Linux 上「设置 → 这台电脑 → Sandbox」可以查看状态、启停 VM 并修改沙箱名、镜像、CPU、内存、代理、网络、CLI 路径和挂载。设置写入 `userData/openbot-microsandbox-v1.json`；首次启动时环境变量仍是默认值来源。

- `Start` / `Stop` 立即作用于当前 microVM。
- 启用开关决定 provider CLI 是否走 VM：关闭时使用 OpenBot 原有进程启动路径。切换需要重启 OpenBot，设置页会显示 `Restart to apply`。
- 修改镜像、CPU、内存或挂载会停止旧 VM；下一次 provider 启动时按新设置重建。
- 非 Linux 平台不显示该页；`status` 返回 `unsupported`。
- `msb` 不存在时状态为 `unavailable`。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `OPENBOT_MSB_SANDBOX` | 空（不启用） | sandbox 名，例如 `openbot-msb` |
| `OPENBOT_MSB_IMAGE` | `docker.m.daocloud.io/library/node:22-slim` | OCI 镜像 |
| `OPENBOT_MSB_MSB_PATH` | `~/.microsandbox/bin/msb` | CLI 路径 |
| `OPENBOT_MSB_MOUNTS` | `~:~:ro` | 逗号分隔的 `host:guest[:opts]` |
| `OPENBOT_MSB_PROXY` | 空 | 出站代理，例如 `http://127.0.0.1:10808` |
| `OPENBOT_MSB_CPUS` | `2` | vCPU |
| `OPENBOT_MSB_MEMORY` | `2048` | 内存 MB |

## 构建与启动

```sh
cd upstream
bun install --frozen-lockfile
bun run build

cd ../app
./start-openbot-msb.sh
```

首次启动会创建 sandbox（约 1 秒）。之后复用。

## 已验证

- microVM 启动 0.52 秒，KVM 正常。
- `msb exec --stream` 双向 stdin/stdout：宿主写两行 JSON，guest 原样回显，退出码 0。
- 宿主目录 bind mount 双向可见；父目录只读时，子目录可单独挂成读写。
- VM 内 DNS 和出网正常。
- `pi` CLI 在 VM 内可运行（`pi --version` → 1.7.0，JSONL 输出正常）。
- OpenBot 构建通过，launcher 日志确认 `pi` 的探测和启动经过 `msb exec`。
- 应用退出（`before-quit` → teardown）执行 `msb stop`，日志出现 `stopped sandbox openbot-msb`，`msb status` 变为 `stopped`。
- 停止后再次启动，`ensure` 自动 `msb start`，沙箱回到 `running`，路径与数据都复用。
- `kill -9` 主进程时，启动脚本的 `trap ... EXIT` 兜底停止沙箱。
- 类型检查：`typecheck:contracts`、`typecheck:node`、`typecheck:renderer`、`typecheck:storybook`、`i18n:check`、`check:ui` 通过。

## 未验证 / 已知限制

- **pi 的常驻 RPC 进程**：代码路径已接通，但还没有创建 agent 跑一次完整会话来确认 `pi --mode rpc` 在 VM 内常驻。
- **模型调用**：本机代理节点当前对 OpenAI 超时，VM 内同样失败。需要恢复节点并设置 `OPENBOT_MSB_PROXY`。
- **MCP 工具回连**：OpenBot 的 MCP server 在宿主 `127.0.0.1`，VM 内不可达。browser、dashboard 等工具会不可用，需要 vsock 桥或暂时禁用。
- **进程组停止**：launcher 用 `detached: true`，OpenBot 的 `process.kill(-pid)` 作用于 `msb exec` 客户端进程组；实测杀客户端会终止 guest 进程，但真实 pi 常驻会话尚未验证。整个 microVM 由退出时的 `msb stop` 关闭。
- **大输出/背压**：`msb exec --stream` 在长时间、高频 stdout 下的表现未压测。
- **设置页交互**：类型检查通过，但尚未在真实 Electron 窗口里手动点击每个字段验证。
- **设置变更中断**：修改镜像、CPU、内存或挂载会停止正在运行的 VM，正在执行的 provider 会话会中断。
- **状态刷新**：状态事件覆盖启停和设置变更；VM 被外部停止时，界面在下一次读取状态前不会自动更新。
- **平台**：只对 Linux 生效。Windows 仍用原 `ProcessLauncher`，macOS 仍用 `sandbox-exec`。
- **许可证**：OpenBot 是 PolyForm Noncommercial，仅限非商业使用。

## Upstream sync

The changes live on `feature/microsandbox`, based on upstream `eb9cfc3`. Keep
`main` as a mirror of upstream and rebase the feature branch on each release:

```sh
git remote add upstream https://github.com/nightly-labs/openbot.git   # once
git fetch upstream main
git rebase upstream/main
bun install --frozen-lockfile
bun run build
```

Conflict hotspots:

- `src/main/application-services.ts` — launcher injection
- `src/backend/pi-client.ts`, `src/backend/pi-rpc.ts` — pi spawn
- `src/main/account-service-access.ts`, `src/main/central-auth-manager.ts` — local-only mode
- `src/main/ipc/credits-handlers.ts`, `src/main/ipc/hosted-server-handlers.ts` — cloud IPC short circuits

If a release changes the `ProcessLaunch` interface, update
`src/main/microsandbox-launcher.ts` first; everything else builds on it.
