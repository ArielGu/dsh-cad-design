# DSH AI Design · 技术设计与目标目录

[总体架构](architecture.md) · [迁移计划](ai/README.md) · [迁移前的技术基线](ai/legacy-technical.md)

工程采用 Node.js 24、TypeScript 和 pnpm workspace。Web 使用官方 Harness 宿主与 React 插件，沿用 Zod 校验、Chokidar 监听、Vitest 和 Playwright。以已验证的 Harness 0.3.0-rc.2 为起点，锁定配套版本，通过 Profile、patch 和插件扩展官方包。

## 目标文件结构

下图是目标结构，新增目录随对应迁移阶段落地。当前已落地 apps、plugins、packages 和 configs/patches。旧工作台独立放在 apps/legacy-web，绘图项目继续放在同级目录。尚无实现的目录（包括 apps/desktop）暂不创建。官方 Web 和插件原型保留 JavaScript 与 JSX，文件位置见[现有代码去向](#现有代码去向)。

~~~text
dsh-ai-design/
├── apps/
│   ├── web/
│   │   ├── src/
│   │   │   ├── server.ts              # 唯一 Web 启动入口
│   │   │   └── bootstrap.ts           # 组装宿主、插件与配置
│   │   └── package.json
│   └── desktop/                       # 后续按需接入 Electron
├── bundles/dsh-ai-design/             # 构建产物的统一安装入口
│   ├── package.json                   # dsh.bundle.patch 与客户端声明
│   ├── cordis.patch.yml               # 注册服务、侧栏、预设和工具
│   ├── presets/                       # 角色能力模板，运行时解析项目绑定
│   └── build.mjs
├── plugins/
│   ├── dsh-drawing-service/           # 向宿主注入业务服务与执行器
│   ├── dsh-drawing-tools/             # DSH 原生工具和结果转换
│   ├── dsh-design/
│   │   ├── src/
│   │   │   ├── server/
│   │   │   │   ├── index.ts           # 注册、依赖注入与释放
│   │   │   │   ├── routes.ts          # 同源预览与下载
│   │   │   │   ├── rpc.ts             # 项目、Run、审核命令
│   │   │   │   └── events.ts          # 会话订阅与快照推送
│   │   │   └── client/
│   │   │       ├── index.tsx          # 注册官方侧栏扩展
│   │   │       ├── api/
│   │   │       ├── stores/
│   │   │       └── features/
│   │   └── package.json
│   ├── dsh-codex-provider/
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── provider.ts            # 专业任务执行入口，保留 SDK 探针
│   │   │   ├── session.ts             # 委派请求与 Thread 映射
│   │   │   ├── messages.ts
│   │   │   ├── events.ts
│   │   │   └── approval.ts            # 审批与中断
│   │   └── package.json
│   └── dsh-drawing-agents/
│       ├── src/
│       │   ├── index.ts
│       │   ├── presets.ts
│       │   ├── loader.ts              # 从绘图项目加载角色
│       │   ├── skills.ts
│       │   └── permissions.ts
│       └── package.json
├── packages/                          # 各包独立声明 package.json
│   ├── server/src/                     # 业务服务，无监听端口
│   │   ├── index.ts
│   │   ├── projects/project-service.ts
│   │   ├── sessions/session-service.ts
│   │   ├── tasks/task-service.ts
│   │   ├── runs/run-service.ts
│   │   ├── workflow/
│   │   │   ├── workflow-service.ts
│   │   │   ├── manifest-reader.ts
│   │   │   └── manifest-watcher.ts
│   │   ├── artifacts/artifact-service.ts
│   │   ├── reviews/review-service.ts
│   │   └── storage/                    # 本地关联与恢复信息
│   ├── drawing-executor/src/           # Python CLI、取消、回执与错误归类
│   ├── codex-adapter/src/
│   │   ├── adapter.ts
│   │   ├── project-agent.ts
│   │   └── protocol/
│   ├── drawing-ui/src/
│   │   ├── workflow/Board.tsx
│   │   ├── preview/Viewer.tsx
│   │   └── artifacts/
│   └── shared/src/
│       ├── types/
│       ├── contracts/
│       └── schemas/
├── configs/
│   ├── profiles/                       # 官方宿主配置
│   ├── patches/                        # 保留试验与回退配置
│   └── projects/                       # 项目配置样例
├── scripts/                            # 启动、构建与联调
├── tests/                              # unit、integration、e2e、fixtures
├── docs/
├── package.json
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── tsconfig.base.json
└── README.md
~~~

## 模块边界与通信

- **启动**。apps/web 负责组装和退出，只有官方宿主绑定回环地址。插件卸载时释放订阅、文件监听和子进程。业务包只导出方法和事件，可脱离 Web 单测。
- **请求**。客户端经宿主通道发起查询或命令。服务端插件从宿主取得身份，校验来源、会话及项目授权，再调用业务包。[H1](ai/h1.md) 已验证 ctx.webServer.register 同源路由、HTTP 命令和 SSE 快照推送。宿主 Peer 与侧栏 Session 需分别核验。
- **状态**。业务包从 task.yaml、Manifest、Handoff 重建快照。事件按项目、会话和 Run 隔离。切换会话时解除旧订阅，断线重连先取最新快照。
- **文件**。浏览器只提交成果 ID。服务端解析授权根目录、拒绝符号链接和越界路径，核对大小与 SHA-256 后经同源响应返回文件。禁止任意路径、原始 RPC 或凭据透传。
- **装配**。构建时生成客户端和宿主模块，在干净 Profile 安装 Bundle。基础 patch 注册共享服务和角色模板，按会话解析项目配置，不把项目路径、凭据或任务内容编进安装包。现有 bootstrap 与 review patch 保留作对照。
- **依赖**。dsh-drawing-service 注入 packages/server 及执行器接口。dsh-design 负责面板和同源请求，dsh-drawing-tools 负责 Agent 工具。两个入口共享业务校验与结果记录。packages/server 不导入 Cordis、模型 SDK 或具体执行器。

## 主会话和专业角色

新会话默认使用 DSH 的 project-orchestrator Preset。主模型须能完成多轮工具调用、回填结果和取消。沿用 DSH 的上下文压缩、会话事件、用户提问和子任务能力。默认关闭绕过业务服务的通用写入工具，包括可直接操作绘图根目录的 Shell 和文件工具。

从项目 TOML 读取角色指令，从活动 Pack 解析阶段操作者、专业 profile、Skill 和执行约束。按阶段加载必要材料，尊重历史继承策略。工具集合取角色、Pack、项目授权及当前模式的交集。下表为能力上限，实际分派以 Pack 为准。遇到 coordinator 自行执行的阶段，保留原路由。

| Preset | 允许请求的业务能力 |
| --- | --- |
| project-orchestrator | 绑定与检查 Run、调度、请求阶段验收、收集设计决定、请求应用 |
| reference-learning | 读取指定参考图、解析与规则提取 |
| target-adaptation | 空间识别、规则匹配与目标适配 |
| generation | 在授权范围生成候选，提交候选回执 |
| review | 读取必要证据、请求校验、返回意见 |
| export | 对已通过审批和交付前置检查的版本请求导出 |

## 工具契约与执行器

以下名称为拟定接口。DSH 从受信会话上下文解析绑定和角色。模型参数不得指定项目根、线程、任意命令、角色权限或审批结论。工具即使被直接调用，业务服务仍要核验绑定、阶段和版本。

| 操作 | 输入与返回 | 执行边界 |
| --- | --- | --- |
| `drawing_get_run` | 当前绑定 → 阶段、Pack、清单版本与阻塞码 | 只读，未绑定时引导选择任务 |
| `drawing_inspect_recovery` | 当前阶段与预期版本 → 恢复条件、校验摘要、证据引用 | 调用项目已有检查，缺证据时明确返回未知 |
| `drawing_request_review` | 阶段与输入版本 → 委派记录、意见、输入摘要 | 允许的专业角色或 Codex 单次执行，意见与正式交接分开 |
| `drawing_generate_candidate` / `drawing_validate_candidate` | 输入版本或候选 ID → 候选引用或校验回执 | 经 Pack 路由到现有项目能力，禁止直接推进 Run |
| `drawing_apply_approved_candidate` | 候选 ID 与版本 → 执行回执 | 仅主角色可请求，服务端核实独立人工确认记录和候选哈希 |

**Codex** 沿用 dsh-codex-provider 目录和 packages/codex-adapter。将 H4 的固定委派拆为 DSH 工具和可取消的专业执行接口。复用 App Server 登录、线程续接、增量、审批拒绝和中断。按项目、DSH Session、Run、阶段、输入版本、角色、尝试关联 Thread 和 Turn。只回传授权材料和结构化结果。旧 Thread 保留原归属及 Desktop 续聊能力，遵守原写入锁。SDK 文本探针独立保留，默认不承担 DSH 主模型调用。

**绘图执行器** 在绑定的项目根目录按项目 AGENTS.md 执行预检，按活动 Pack 和 Skill 选择固定的 uv run 命令与类型化参数。复用原有共享成果解析、知识库绑定、CAD 工具、校验器及发布检查。以项目回执核验结果，禁止从模型文本推断成功。即使由 Codex 承担专业任务，正式状态变更仍通过项目编排器执行一次。

## 幂等、确认与恢复

1. 宿主为每次操作分配请求 ID，记录来源、会话、任务、Run、阶段、角色、输入哈希和执行方。重复请求返回在途状态或已有结果，同一 ID 携带不同输入时拒绝。
2. 对同一 Run 的变更串行处理。不同入口使用不同请求 ID 时仍须校验业务动作、预期清单版本和候选哈希，避免重复应用。只有经身份验证的用户交互可登记设计决定。候选变化后原决定失效。
3. 停止时由 DSH 向选定执行器传播取消，核对进程或线程结果。断线只恢复订阅。重启先读取项目状态和原请求回执，执行结果未知时标记待核对。迟到或过期结果保留审计记录，不能覆盖当前候选。

## 现有代码去向

| 当前路径 | 已承担的职责 |
| --- | --- |
| [apps/web/src](../apps/web/src) | server.mjs 启停隔离宿主，bootstrap.mjs 组装插件，选择[只读面板](../configs/patches/web-pilot.yml)或[三插件配置](../configs/patches/web-review.yml) |
| [apps/legacy-web](../apps/legacy-web) | 默认入口、双运行时、对话与导航。Workspace 委托业务包读取清单、校验 Run 和成果 |
| [plugins/dsh-design](../plugins/dsh-design/src) | 同源路由、事件、侧栏。review.js 接入只读快照、复核与取消，index.js 保留 H1 样例回归 |
| [plugins/dsh-codex-provider](../plugins/dsh-codex-provider/src) | provider.mjs 管理线程、增量、拒绝审批与去重。index.js 为 SDK 联调入口 |
| [plugins/dsh-drawing-agents](../plugins/dsh-drawing-agents/src) | 按 Pack 加载当前 Skill 和只读权限，管理六个角色预设、主会话委派和独立复核记录 |
| [packages/server](../packages/server/src/index.ts) | 导出 projects、WorkflowService、readPinnedRun、openReview 和成果读取接口，无 HTTP、Harness 或 Codex 依赖 |
| [packages/codex-adapter](../packages/codex-adapter/src) | App Server 协议、适配器与项目角色配置。pnpm protocol 在包内生成协议 |
| [packages/drawing-ui](../packages/drawing-ui/src) | 旧工作台和官方侧栏共用 Board、Viewer、工作流名称和样式 |
| [packages/shared](../packages/shared/src) | 共享类型、动作校验与客户端契约 |
| [tools/harness](../tools/harness) | 独立 npm 锁文件管理宿主和 SDK，llm.mjs 导出宿主安装的 LlmAdapter |
