# DeepSeek Harness 与 DSH AI Design 接入评估

> 历史选型与实验记录。当前以 [DSH 主 Agent 架构](architecture.md) 为准。

2026-12-16 · 初次选型记录。下文为原 SDK 并行接入方案的依据。[原型验证](ai/feasibility.md)后已决定采用[官方 Web 宿主](architecture.md)，见[迁移计划](ai/README.md)。

**建议保留 DSH AI Design 的 Web 工作台和 Codex 主执行链。** 如果需要 Harness 的模型、插件或子任务生态，先以官方 SDK 接入独立的只读分析会话。若产品目标是直接使用官方 Web 与插件市场，再评估将设计工作区移植为插件。单纯为了复用 Codex 登录，没有引入第二套运行时的必要。

本次按固定提交读取关键源码及依赖声明，未启动 Harness，未验证账户扣费、跨版本兼容性或双运行时联调。下文用“工作台”指本项目，用“Harness”指 DeepSeek 的开源项目。

## 1. 官方架构与接入位置

依据 [官方仓库快照][repo]，抽查的 Agent、Web React 与 Codex 子代理包版本为 0.3.0-rc.2。上游仍处于开发预览期，应锁定同一版本的 SDK、运行时和插件。

| 层次 | 源码机制 | 对工作台的意义 |
|---|---|---|
| 启动与插件 | [Profile、Bundle 与 Cordis][arch] 组合服务、事件和可卸载注册。[base 配置][base] 挂载存储、工具、审批、技能和 Agent 循环 | 可以为独立运行时选择插件。安装 SDK 并不会给现有 Codex 线程自动增加这些能力 |
| 模型 | [LlmAdapter.stream][llm] 接收一次模型请求并返回流式片段，运行时负责选择适配器 | Codex 的一次 turn 内部可以多次推理与执行工具。将整轮伪装为模型调用会产生工具所有权、历史重放和取消语义问题 |
| Agent | [AgentRegistry.setFactory][factory] 只允许一个活动工厂，[默认循环][loop] 已注册工厂 | 自定义 Codex 主驱动需替换或统一分发工厂，并实现事件、会话、恢复与中断。不能并排注册两个默认工厂 |
| 会话与 SDK | [TypeScript SDK][sdk] 启动独立进程，通过 stdio JSON-RPC 驱动 Harness。[API][api] 支持恢复 Session、run 和通知 | 适合在现有 Node 主进程旁增加独立能力。恢复 Harness Session 不等于恢复 Codex Thread |
| Web 与桌面 | [Web 组合][web] 含聊天、审批、会话和右侧栏。[Slots][slots] 与 [右侧栏][right] 提供 UI 扩展位。官方 Desktop 复用 Web 应用 | 选择官方壳时，可挂载设计面板。需接入其宿主通信、会话导航、React 共享和样式体系 |
| 工作流与成果 | [Workflow][wf] 运行编排脚本并分派子任务，[Deliverables][deliver] 展示变更和交付文件 | 不提供本项目的 Run 冻结身份、handoff 哈希、阻塞恢复或人工验收语义。保留绘图项目的编排器与验收链 |

## 2. Codex 接入的三个实际选择

| 能力 | 现有 CodexAdapter | 官方 subagent_codex | 社区 dsh-codex |
|---|---|---|---|
| 角色 | 工作台主执行引擎 | Harness 父 Agent 调用的外部子任务 | 注册到 Harness 的模型提供方 |
| 会话 | 持久 Thread，多轮交互、历史读取和恢复 | 每次新进程、临时 Thread、单轮，无续聊 | 有创建、恢复和映射逻辑。与本项目历史互通待验证 |
| 登录 | 现有 Codex 登录，工作台不保存凭据 | 继承原生环境与配置。使用插件自带 Codex 版本，需验证与本机一致性 | 交给本机 App Server，版本及权限行为需独立验证 |
| 人机交互 | 命令、文件变更、用户提问可往返。额外权限请求默认返回空授权 | 非交互，审批和提问由插件自动处理或拒绝 | 动态工具处理器只接收 item/tool/call，不能直接接管现有审批卡片 |
| 建议 | 正式绘图继续使用 | 独立、无需追问的只读检查，实际只读权限仍须由沙箱落实 | 可参考线程映射，不直接作为生产依赖 |

官方 [Bundle][bundle] 注册的是一个子任务工具。[执行器][runner] 创建子进程，[协议实现][wire] 强制检查 ephemeral，[官方说明][native] 明确只执行一轮。其父 Agent 仍需要可用的模型路由。不能据此推断整个 Harness 都能使用已有 ChatGPT 额度。另有 [pi-ai 模型路由][pi] 可单独配置认证，它不提供现有 Codex App Server 的线程和工具状态。

社区 [SoftSpark 插件][spark] 1.6.2 的 [依赖声明][peer] 只列出 dsh-llm 0.1.1-rc.2 和 0.1.2-rc.1。[入口][entry] 注册模型适配器，[动态工具处理器][dynamic] 拒绝其他请求类型。当前没有证据说明它能在本次官方快照下原样覆盖 M1 的审批与恢复，亦不能仅凭版本差异断言完全不可用。

## 3. M1～M3 保留量

以迁移前的 src 为基线，统计 TS、TSX 和 CSS 物理行，排除自动生成的 Codex 协议、测试、脚本和文档。包含已落地的 M4 阻塞展示，按现有文件职责近似归类，不能还原三个里程碑当日的精确行数。

| 模块 | 行数 | SDK 并行方案的处理 |
|---|---:|---|
| M1 · main/codex | 276 | 保留 Adapter 和项目 Agent 辅助代码。后者目前由 smoke 脚本调用，正式发送路径没有主动调用 startProjectAgent |
| M2 · 壳、对话、服务、通信与共享契约 | 2,652 | 保留聊天、侧栏、样式、Codex 消息转换和 Web 传输。拆分 Workspace，调整模型、账户、会话标识和入口 |
| M3 · workflow、artifacts、Viewer、工作流类型 | 1,546 | 保持现有设计面板、清单监听、验收读取与文件校验。分析结果不参与正式成果计数 |
| 合计 | 4,474 | 其中 CSS 1,190 行 |

**按文件估算影响面**，不以行数估算工期。假设沿用现有 Action 与 Snapshot 通信方式，新增独立运行时模块，把以下五个文件整份划为改动区。

| 预计改动文件 | 行数 | 改动内容 |
|---|---:|---|
| [workspace.ts](../apps/legacy-web/src/main/sessions/workspace.ts) | 444 | 拆出 Codex 事件、审批和会话逻辑，保留工作台关联与清单校验 |
| [App.tsx](../apps/legacy-web/src/renderer/App.tsx) | 661 | 增加引擎选择，按能力显示账户、模型和操作 |
| [main/index.ts](../apps/legacy-web/src/main/index.ts) | 39 | 按需初始化和释放运行时 |
| [client.ts](../packages/shared/src/contracts/client.ts) | 45 | 发送和恢复时区分引擎 |
| [workspace 类型](../packages/shared/src/types/workspace.ts) | 40 | 会话身份与能力声明 |

五个文件共 1,229 行，其余 **3,245 行，约 72.5%** 可优先按原样复用规划。去掉 CSS 后为 **2,055 / 3,284，约 62.6%**。改动区仍含可迁移代码。若 Web 路由、侧栏和消息呈现也要调整，实际原样保留量会下降。新增代码不计入分母。

若改用官方 Web，最明确的可移植部分是 M3 的 Node 读取、监听、文件校验、工作流类型和显示名称，共 458 行。其余 1,088 行设计 UI 可作为移植素材，需接线和样式隔离。若仍保留独立 Codex 服务，M1 的 276 行也可复用。官方壳会接管 M2 的大量职责，不能套用上面的 72.5%。

实施顺序与验收条件见[迁移步骤](ai/README.md)。

[repo]: https://github.com/deepseek-ai/deepseek-harness/tree/5cbf6b8d614020bb10f4c1343b0f26c61a40767f
[arch]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/docs/architecture.md
[base]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/bundle/base/cordis.patch.yml
[llm]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/llm/llm/src/index.ts#L190-L284
[factory]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/core/agent/src/index.ts#L421-L430
[loop]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/core/agent-loop/src/index.ts#L220
[sdk]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/sdk/client/src/index.ts
[api]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/sdk/client/src/api.ts
[web]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/bundle/web-app/cordis.patch.yml
[slots]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/client/ui-slots/README.md
[right]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/client/ui-sidebar-right/README.md
[wf]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/workflow/README.md
[deliver]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/client/ui-deliverables/README.md
[bundle]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/subagent/subagent-codex/cordis.patch.yml
[runner]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/subagent/subagent-codex/src/run.ts#L235-L258
[wire]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/subagent/subagent-codex/src/wire.ts#L291-L328
[native]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/subagent/subagent-codex/README.md
[pi]: https://github.com/deepseek-ai/deepseek-harness/blob/5cbf6b8d614020bb10f4c1343b0f26c61a40767f/packages/llm/llm-pi-ai/README.md
[spark]: https://github.com/softspark/dsh-codex/blob/7c1d187e22cfe97e4bd9c2be8e1285beaf1bf480/README.md
[peer]: https://github.com/softspark/dsh-codex/blob/7c1d187e22cfe97e4bd9c2be8e1285beaf1bf480/package.json#L91
[entry]: https://github.com/softspark/dsh-codex/blob/7c1d187e22cfe97e4bd9c2be8e1285beaf1bf480/src/index.ts#L324-L333
[dynamic]: https://github.com/softspark/dsh-codex/blob/7c1d187e22cfe97e4bd9c2be8e1285beaf1bf480/src/adapter.ts#L677-L688
