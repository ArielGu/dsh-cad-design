# DSH AI Design · 双运行时技术基线（归档）

> 以下目录和接口属于迁移前的自研 Web。新方案见[技术设计](../technical-design.md)。

本文记录实现[产品设计](../product-design.md)的框架选择、代码组织和运行边界。业务流程见[总体架构](../architecture.md)，里程碑与验证命令见[第一阶段计划](../phase-1.md)。

## 框架选择

采用单个 TypeScript 工程。React 工作台通过 DshClient 访问本机服务。在 Node.js 中分离会话管理、运行时路由和绘图目录读取。Codex 是默认引擎，DeepSeek Harness SDK 按需加载。具体实施见[迁移步骤](dual-runtime.md)。

| 决定 | 依据与取舍 |
| --- | --- |
| Vite + React、Node.js 本地服务 | 浏览器直接访问。开发时 Node.js 处理 API 和事件流，通过 Vite 中间件提供前端，部署时由本机服务同源提供静态页面和接口 |
| HTTP + SSE | 命令和审批答复走 HTTP，流式消息、状态和待处理请求通过 SSE 推送。浏览器只连接 DSH 服务 |
| Node.js 24、pnpm、TypeScript | 固定开发环境主版本，使用锁文件管理依赖。Adapter 可脱离 Electron 独立运行和测试 |
| React、Tailwind CSS、Lucide | M2 采用原生控件与自定义样式，暂未引入 shadcn/ui。用 react-resizable-panels 管理三栏，react-markdown 渲染消息 |
| Zustand、Zod | Zustand 管理界面与会话视图，Zod 校验跨进程输入和业务数据。正式出图状态由绘图项目维护 |
| Chokidar、本地 JSON | M3 监听任务索引、运行清单及交接记录。M2 直接读取 Codex 会话列表，以环境变量配置项目目录。跨项目查询、批量任务增加后再评估 SQLite |
| Vitest、Playwright | Vitest 覆盖协议和业务逻辑，Playwright 用于浏览器端到端验收。真实模型联调单独运行 |

## 原方案目录

下图列出主要职责。“预留”仅在需要桌面宿主时实现。

~~~text
dsh-ai-design/
├── docs/
│   ├── architecture.md              # 目标架构
│   ├── technical-design.md           # 模块边界
│   ├── product-design.md
│   ├── phase-1.md                    # 现有实现与验收
│   ├── deepseek-harness-analysis.md  # 选型依据
│   └── ai/README.md                  # 迁移步骤
├── src/
│   ├── main/
│   │   ├── index.ts                  # 按项目组装和关闭服务
│   │   ├── runtime/                  # 项目级运行时路由
│   │   │   ├── types.ts              # 内部 Runtime 接口
│   │   │   ├── registry.ts           # 运行时选择和生命周期
│   │   │   ├── codex.ts              # 拆分 Workspace 的 Codex 逻辑
│   │   │   ├── harness.ts            # 只读分析会话与历史
│   │   │   ├── sdk.ts                # 隔离进程与协议校验
│   │   │   └── worker.mjs            # 官方 SDK 调用
│   │   ├── codex/                    # 保留 adapter、project-agent 和生成的 protocol
│   │   ├── sessions/                 # workspace.ts 协调会话，items.ts 转换 Codex 消息
│   │   ├── projects/                 # 本地项目与目录授权
│   │   ├── workflow/                 # manifest-reader、manifest-watcher
│   │   ├── artifacts/                # 文件访问与哈希校验
│   │   ├── web/                      # HTTP、SSE、静态资源
│   │   └── ipc/                      # 预留
│   ├── preload/                      # 预留
│   ├── renderer/
│   │   ├── App.tsx                   # 新建会话时选择引擎
│   │   ├── components/
│   │   ├── features/                 # sidebar、chat、workflow、preview
│   │   ├── stores/
│   │   └── platform/                 # Web 客户端与可选桌面适配器
│   └── shared/
│       ├── types/                    # 会话标识、能力、快照和绘图数据
│       └── contracts/                # DshClient、Action 校验
├── tools/harness/                    # 可选 SDK 独立依赖与锁文件
├── scripts/                          # 冒烟测试和 Web 联调
└── tests/                            # 契约、适配器、业务回归
~~~

## 运行时接口

| 模块 | 契约与职责 |
| --- | --- |
| Workspace | 以项目、引擎、原生会话 ID 联合定位会话。保留 Run 关联、清单版本复核与事件分发。旧会话缺少引擎字段时归属 Codex |
| RuntimeRegistry | 按项目和引擎管理实例，先检查能力再派发请求。未启用 Harness 时不加载 SDK 或启动子进程 |
| Runtime | 统一声明可用性、能力、会话创建与恢复、发送、停止、事件订阅和关闭。模型列表、审批与用户提问按引擎能力开放。事件带会话和执行标识，回复额外校验请求 ID |
| CodexRuntime | 复用 CodexAdapter，通过 stdio JSON-RPC 驱动本机 App Server。负责账户与额度、模型、Thread、Turn 和反向请求。绘图项目根目录作为工作目录 |
| HarnessRuntime | 通过官方 SDK 启动隔离进程，用原生 Session 恢复历史，映射通知和取消。仅接收授权材料副本，隔离目录与文件访问策略共同限制写入范围 |
| DrawingCatalog | 由 workflow 与 artifacts 模块提供。读取权独立于会话引擎，正式修改和审核只能经 Codex 主会话提交 |

## Web 运行与 Electron 迁移

| 边界 | 首期 Web | 可选 Electron |
| --- | --- | --- |
| 启动 | Node.js 入口启动服务并提供页面 | 桌面主进程组装同一组服务，创建窗口 |
| 请求与事件 | `renderer/platform` 封装 HTTP 和 SSE | preload 通过 contextBridge 暴露受控 IPC 方法，适配同一接口 |
| 项目与文件 | 按项目 ID 选择，按产物 ID 预览或下载 | 可增加目录选择、定位文件、外部打开等能力 |

迁移时复用 React 组件、状态管理、共享契约、Node.js 业务模块及两种运行时适配器，用同一套契约测试验收桌面适配器。

### 接口与运行约束

- **依赖方向**。组件和 Store 只调用注入的 `DshClient`。项目选择、会话恢复、消息发送、审批、中断、产物读取和事件订阅均使用可序列化参数。订阅返回取消函数。浏览器 API、Electron IPC 和 Node.js 对象留在各自适配层。
- **会话来源**。DSH 在新建 Codex 线程后、发送首轮消息前，把线程 ID 追加至 `~/.local/share/dsh-ai-design/<项目 ID>/codex-threads.txt`。列表按项目目录与索引共同过滤，跳过不含 DSH 线程的分页。Desktop 改名或续聊不改变归属。索引不含对话正文。未登记的历史会话默认隐藏，不依据标题、内容或客户端版本自动导入。迁移机器时需同时保留 Codex 历史和 DSH 索引，项目 ID 取决于绝对路径。
- **线程交接**。每个项目的常驻 Codex 进程处理账号、模型和历史查询。打开会话使用 `thread/read` 并包含轮次。每次发送单独启动写入进程，新会话使用 `thread/start`，已有会话核对目录和 ID 后执行 `thread/resume`。完成、失败或中断后清理本轮失效审批并关闭对应进程。同一线程的后续操作等待释放，其他线程独立运行。CLI 0.148.0 实测仅调用 `thread/unsubscribe` 后写锁仍可能保留。占用冲突不重放消息，不另开线程。
- **交接验证**。`pnpm test` 包含多会话审批隔离、释放、只读打开和占用冲突测试。`pnpm test:thread-release` 使用真实账号在当前目录创建测试线程并调用模型，验证另一 App Server 能接手、占用时 DSH 拒绝发送。2026-12-16 另通过 Desktop 会话接口在同一测试线程完成第二轮，返回首轮校验码，4317 重新打开后读到该回复。此验证不覆盖桌面侧栏的视觉排序。
- **连接与恢复**。本机服务按项目管理 Codex App Server 与可选的 Harness 进程，页面只管理订阅。重连时同步会话快照与未回答请求，通过带版本号的完整快照替换页面状态，避免重复追加。提交审批时校验请求 ID，防止多标签页重复答复。重启服务后重新握手并核对磁盘进度。
- **访问范围**。服务仅监听回环地址，校验 Host、来源和会话身份。服务端将项目与产物 ID 解析为授权目录内的文件。浏览器不接收引擎凭据，不提供任意 Shell、文件路径或原始 RPC 代理。
- **状态来源**。引擎事件表示实时活动，Run Manifest 和 Handoff 决定正式阶段和成果版本。`turn/completed` 仅表示本轮交互结束。

## 调度和会话边界

每个 Run 只由绘图项目的 `project-orchestrator` 调度。工作台把正式反馈交回原 Codex 主会话，分析引擎不持有阶段执行权。

| 对象 | 生命周期与约束 |
| --- | --- |
| 主会话 | 正式设计按 Task 复用 Codex Thread。保存用户交流与设计摘要，已确认的决策另行持久化 |
| 分析会话 | 独立的 Harness Session，只保存分析历史。用户采纳建议时在正式会话重新核对 Run 版本 |
| 专业会话 | 按 Run 和 Profile 隔离，关联 Stage、尝试次数与检查点。按 Pack 要求复用视觉迭代实例，独立审查隔离上下文 |
| 阶段输入输出 | 通过 Agent Packet 传必需输入和版本引用。大型 CAD 数据留在磁盘，正式交接由协调者验收 |
| 确定性步骤 | 复用现有 Python 工具，避免为每次几何计算或校验单独创建会话 |

## M3 绘图数据流

- `manifest-reader.ts` 从项目的 `.codex/tasks/<task>/task.yaml` 读取门店与 Run 索引，校验运行清单的 Task、门店、Run 和图种。阶段以清单为准。运行清单无阶段时展示尚未规划。
- `manifest-watcher.ts` 监听任务索引、运行清单和交接记录。变化后防抖重读，通过现有 SSE 快照更新界面。执行日志、工具审批和设计审核各自独立。
- 根据已验收文件、交接输出路径和哈希归类成果。共享文件路径不同的情况下使用已完成阶段声明的输出槽位。仅按槽位名区分阶段与最终成果，分类不代表已授权发布。
- 服务端按文件 ID 查表，限制目录、拒绝符号链接，并在预览和下载前核对大小和 SHA-256。界面通过 `DshClient.artifactUrl` 获取资源地址，后续桌面端可提供同等的受控协议。
- 关联 Codex 主会话后发送消息时携带当前清单版本，服务端重新读取并拦截过期引用。审核与修改草稿额外保存起草时的版本，需用户主动发送。

## 自定义 Agent 兼容策略

现有角色验证脚本从 `.codex/agents/<name>.toml` 读取角色指令、模型及推理强度。优先精确匹配账号模型目录，再尝试移除 `openai.` 前缀。模型或强度不支持时报告具体配置问题，避免静默替换。

- **原生消息委派**。由主会话调用 `spawn_agent`，通过 `message` 传递角色指令与任务。启动事件兼容 `collabAgentToolCall` 和 `subAgentActivity`。核对子会话归属、完成状态与结果，任务名称不能证明原生角色已加载。
- **DSH 独立会话**。通过 `thread/start` 传入 `developerInstructions`、模型及推理强度，核对实际返回配置。DSH 的 `projectRole` 与服务端 `agentRole` 分开记录。当前实现为只读临时会话，生产接入还需验证权限、持久化和恢复契约。

两条路径均已完成只读联调。服务端原生命名角色仍未通过严格验证，正式出图能力由 M4 验收。
