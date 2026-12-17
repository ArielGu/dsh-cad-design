# 原工作台的可选 Harness 只读分析

> 本文适用于迁移前的自研 Web。新架构由 Harness 托管 Web，开发顺序见[迁移计划](README.md)。

[迁移进度](README.md) · [目标架构](../architecture.md)

默认只运行 Codex。当前分析适配器使用 macOS 的 `sandbox-exec`，其他平台保留 Codex 工作台。官方 CLI 和 TypeScript SDK 均锁定在 `0.3.0-rc.2`，以独立的 `sdk` Profile 工作。每一轮在独立进程恢复同一原生 Session，停止时终止该轮进程组。冷启动有额外延迟。

## 安装与离线模型测试

在工作台根目录使用 Node 24。主工程仍由 pnpm 管理，可选 SDK 的 npm 锁文件在 `tools/harness`，与主工程依赖分开。

```sh
npm ci --prefix tools/harness --ignore-scripts --no-audit --no-fund
pnpm test:harness
```

测试会在临时目录启动官方 SDK、CLI 和本机模拟模型，验证握手、发送、事件、提问、取消和跨进程历史恢复。模拟模型只监听回环地址。此测试无需真实模型凭据，不能证明线上认证、计费或回答质量。

## 启用一个项目

1. 用 `DSH_HARNESS_PROJECT` 指定已列入 `DSH_PROJECTS` 的一个项目，使用真实绝对路径。默认 SDK 在 `tools/harness`，可通过 `DSH_HARNESS_SDK` 指定另一份包含相同版本 node_modules 的目录。
2. 配置独立模型提供方。下面的命令计算该项目的隔离目录，使用默认绘图项目作为示例。

```sh
export DSH_HARNESS_PROJECT="$(cd ../store-drawing-agent-project && pwd -P)"
project_id="$(node --input-type=module -e 'import {projects} from "@dsh/server"; console.log(projects(process.env.DSH_HARNESS_PROJECT)[0].id)')"
runtime="$HOME/.local/share/dsh-ai-design/$project_id/runtime"
mkdir -p -m 700 "$runtime"
export DSH_HARNESS_PROVIDER=deepseek-official
export DSH_HARNESS_MODEL=deepseek-v4-flash
```

3. 若使用上述示例，在隔离目录的 `api-key` 文件内只填写该提供方的密钥，限制为当前用户可读写（0600）。工作进程将其作为 `DEEPSEEK_API_KEY` 提供给 SDK 子进程。密钥以明文保存在本机，不要写进项目、聊天或命令历史。自定义模型可改用可信的 `route.yml`，对应调整 provider 和 model，参考[本地路由测试](../../scripts/smoke-harness.ts)。该文件属于受信任的运行时配置，仅加载自己审核过的内容。不得复用或复制 Codex 令牌。
4. 在同一个终端启动 `pnpm start:legacy`。若刚初始化工程，先执行主工程的 `pnpm install`、`pnpm check`、`pnpm build`。在设置中核对引擎状态。初始化成功表示 SDK 接受模型路由，实际凭据和额度要以真实请求为准。

## 使用与回退

- 新建会话时选择「Harness · 只读分析」。只发送输入文字和主动勾选的阶段摘要。摘要包含图种、阶段及阻塞码，不含文件路径、门店标识和图纸正文。用户输入也会送往所选提供方，请自行确认材料范围。
- 分析工作目录为 `runtime/work`，SDK 数据保存在 `runtime/home`。项目目录位于沙箱允许范围之外。模型连接需要网络。每个项目的 `history.json` 保存本机对话视图和版本引用，不保存待答请求。
- 若分析时附上摘要，可将建议带回已关联同一 Run 的空闲 Codex 会话。先核对草稿，再手动发送。版本变化时需重新核对，分析结果不进入正式成果。
- 停用时先停止在途分析，关闭工作台服务，取消 `DSH_HARNESS_PROJECT` 后重启。原分析历史保留，重新启用同一项目后恢复。故障不会把请求自动转交给 Codex。
