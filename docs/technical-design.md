# DSH AI Design · 技术设计与目标目录

[总体架构](architecture.md) · [迁移计划](ai/README.md) · [迁移前的技术基线](ai/legacy-technical.md)

工程采用 Node.js 24、TypeScript 和 pnpm workspace。Web 使用官方 Harness 宿主与 React 插件，沿用 Zod 校验、Chokidar 监听、Vitest 和 Playwright。以已验证的 Harness 0.3.0-rc.2 为起点，锁定配套版本，通过 Profile、patch 和插件扩展官方包。

## 模型与业务模式

[主模型适配器](../bundles/dsh-ai-design/src/providers/main-model.ts)实现 DSH 的 LlmAdapter。默认路由为 drawing-codex / codex-default，经本机 App Server 获取当前账号的默认模型和推理等级。每步传入 DSH 消息、已授权的绘图工具声明和工具回执，使用一次性只读线程。只支持文本及工具消息，附件不发送。结构化输出解析成标准工具调用事件或流式文本。调用 ID 由适配器生成，执行、结果关联、授权及取消由 DSH 负责。Codex 端不执行绘图工具。

设置 `DSH_MODEL_PROVIDER=deepseek` 选择内置的 deepseek-official 路由。主模型、是否委派专业复核、是否开放出图分别配置。只有主模型为 Codex 时才传入 DSH_MAIN_CODEX_HOME，只有开启专业委派时才传入 DSH_CODEX_HOME。专业委派与正式写入继续使用互斥的业务模式。

## 天花出图的运行边界

[状态机](../bundles/dsh-ai-design/src/workflow/confirmation.ts)分别处理主会话的工具请求和所有者的预览、决定。模型只能提供清单版本及已获批的申请引用。[执行适配器](../bundles/dsh-ai-design/src/workflow/production.ts)从绑定项目读取设计和校核摘要，检查环境与清单，独占登记决定并调用天花流程。[Python 入口](../bundles/dsh-ai-design/src/production.py)按冻结版本、当前阶段和 Pack 路由筛选命令。终审通过后由项目发布，Bundle 复核门店索引和四份文件，工作区重新绑定已核验版本。参见[恢复边界](ai/h11.md)。

## 目标文件结构

`bundles/dsh-ai-design` 是应用代码的归属目录。T1 至 T7 已落地的文件列出具体路径，其余目录随功能迁移创建。

~~~text
bundles/dsh-ai-design/
├── package.json · tsconfig.json · cordis.patch.yml
├── presets/project-orchestrator.patch.yml
├── src/
│   ├── index.ts                    宿主插件入口
│   ├── types/
│   │   ├── agent.ts                角色和只读权限
│   │   ├── drawing.ts              版本绑定、工具名称和调用接口
│   │   └── workflow.ts             恢复证据和清单更新
│   ├── runtime/
│   │   ├── host.ts                 宿主服务和会话绑定接口
│   │   ├── application.ts          Profile、Web 子进程与退出清理
│   │   ├── catalog.ts              项目、工作区和版本配置校验
│   │   ├── workspace.ts            创建会话与增量加载任务
│   │   ├── session.ts              会话绑定、恢复与版本推进
│   │   └── lifecycle.ts            取消传播、重连与等待工具退出
│   ├── agents/
│   │   ├── presets.ts              六个角色定义与 TOML 读取
│   │   ├── specialists.ts          五个专业预设注册
│   │   ├── loader.ts               Pack、Skill 和只读策略校验
│   │   └── dispatch.ts             委派、去重与中断恢复
│   ├── tools/
│   │   ├── registry.ts             按运行模式注册 DSH 工具
│   │   ├── arguments.ts            参数声明、严格校验与版本比对
│   │   └── reader.ts               当前阶段与恢复条件查询
│   ├── providers/
│   │   ├── selection.ts            模型选择、凭据与历史隔离
│   │   ├── main-model.ts           DSH 消息和流式工具事件
│   │   ├── codex.ts                推理、专业线程与视觉观察
│   │   └── adapter.ts              App Server 通信及进程回收
│   ├── project/
│   │   ├── manifest.ts             原始清单与 Run 绑定
│   │   ├── repository.ts           版本固定的快照、订阅和文件访问
│   │   ├── snapshot.ts             只读副本与源文件复核
│   │   ├── intake.ts               由宿主选择 CAD 输入并建立 Run
│   │   ├── recovery.ts             恢复回执及阻塞原因汇总
│   │   └── artifacts.ts            预览、设计校核和交付回执核验
│   ├── commands/checkout.ts        宿主人工命令
│   ├── workflow/
│   │   ├── front.ts                CAD 提取与输入准备
│   │   ├── packet.ts · vision.ts   视觉分析任务包、工具和恢复
│   │   ├── confirmation.ts         人工预览、确认、过期及取消
│   │   ├── production.ts           发布环境与审批记录
│   │   ├── gate.ts · receipts.ts   阶段条件与回执结构
│   │   └── ceiling.ts              应用、终审和交付核验
│   ├── executor/
│   │   ├── index.ts                宿主导出
│   │   ├── process.ts              uv 子进程、超时、输出限制和取消
│   │   ├── preflight.ts            Pack、知识、输入及恢复证据
│   │   └── test-run.ts             隔离样例与执行历史
│   ├── server/routes.ts            同源授权、会话路由及事件流
│   └── client/
│       ├── index.tsx               注册 DSH 侧栏与会话插槽
│       ├── useDrawing.ts           会话事件流、断线重连和替换处理
│       ├── Workspace.tsx           授权、任务切换、阶段进度与共享 Board
│       ├── Actions.tsx             只读复核与隔离测试
│       ├── Delivery.tsx            方案预览、人工决定和交付下载
│       └── panel.css               侧栏作用域样式
└── tests/                          包内契约测试
~~~

### 类型检查与构建

- [Bundle 配置](../bundles/dsh-ai-design/tsconfig.json)继承根目录严格配置，检查入口、TS、TSX 和包内测试。过渡期允许导入 JS，`checkJs` 关闭，未迁移的 JS 仍需运行时校验和回归测试。新模块使用显式类型导入与可擦除的 TypeScript 语法。
- `pnpm check:bundle` 单独检查应用，`pnpm check` 同时覆盖仓库和 Bundle。用 `pnpm build:bundle:verify` 构建服务器与浏览器产物，输出到 `dist/package`，不更新发行目录。使用 `pnpm pack:bundle` 发行前另行分配新版本。包对宿主继续提供 ESM 和现有导出名。
- 共享 `Run`、`RunPin` 与快照服务沿用 `@dsh/shared` 和 `@dsh/server`。外部 JSON 从 `unknown` 开始校验。角色只能注册声明的只读 persona。版本绑定检查路径段及 SHA-256，同时保留恢复证据。工具名称清单供模型过滤和 TS 调用方共用，实际可用集合继续受会话、预设和运行模式限制。
- `front.py`、`production.py` 随包原样交付。T5 迁移进程管理和编排接口，保留 Python 项目的原生校验和绘图算法。跨语言协议按命令校验输入、退出状态与结果，先核对证据再推进阶段。

## 执行与恢复

[执行器](../bundles/dsh-ai-design/src/executor/process.ts)通过参数数组调用 uv，显式设置运行环境，标准输出与错误合计最多 8 MiB。超时、取消或输出超限时终止整个进程组，等待关闭后返回。Python 入口随发行包放在同一目录。项目 CLI 返回的状态、哈希、阶段和交付文件必须符合对应命令的约定。

预检区分冻结执行指纹和发布回执。人工确认绑定会话、版本、候选摘要及一次性申请，变更版本后不能沿用原决定。发布前独占登记决定，应用前独占登记执行申请。发布结果不明确时暂停并保留记录，核对清单、交接与回执后再决定恢复方式。隔离测试的运行记录由 SQLite 保存，进程异常退出后标记为 `unknown`，重复请求不能触发第二次执行。

## 项目和工具边界

[清单读取](../bundles/dsh-ai-design/src/project/manifest.ts)从宿主指定的原始文件提取 Run 身份和版本，使用 `@dsh/server` 读取相应任务索引、Pack 及交接记录。[项目仓储](../bundles/dsh-ai-design/src/project/repository.ts)通过绑定后的文件 ID 取回内容。发送前复查交接、清单、快照版本和当前会话授权，拒绝在版本推进中返回旧文件。审批前校验设计包、校核成果和预览哈希，交付后按门店、图种、任务和 Run 检查回执路径及哈希。

[参数定义](../bundles/dsh-ai-design/src/tools/arguments.ts)同时生成 DSH 参数声明和运行时白名单。工具入口拒绝未声明的字段，会话服务再次核对参数和当前版本。发布工具仅接受版本、候选摘要和申请 ID，所有者在面板查看预览并确认后，状态机才允许消费对应申请。

## 统一 Bundle 装配

参考 nanoMuse 的 [package.json](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/package.json)、[Host patch](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/cordis.patch.yml) 与 [Preset patch](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/presets/nanomuse.patch.yml)。H6 在锁定版本上验证声明格式，记录实际加载顺序和兼容差异。

| 层次 | H6 最小实现 | 后续扩展 |
| --- | --- | --- |
| 包入口 | workspace 纳入 `bundles/*`。包清单通过 `dsh.bundle.patch` 声明配置，通过 `dsh.client` 和导出项关联客户端及宿主模块 | H8 从同一清单构建版本化安装包，检查依赖与资源完整性 |
| 宿主 | `cordis.patch.yml` 注册包根、共享服务和面板路由。客户端挂在包根，复用 Board 与 Viewer | H7 接入可选 Codex 服务，H8 接入 Python 执行器 |
| 角色 | 主角色 patch 设定绘图会话默认预设，按 Agent 实例挂载两个只读工具，复用宿主服务 | H7 按项目 TOML 动态注册五个专业预设并启用可选委派工具 |
| 启动 | apps/web 选择隔离 Profile，加载本地构建的包。Profile 只保存环境配置和覆盖项 | H8 改用安装产物验证，H10 切换默认入口 |

T2 后，`scripts/start.mjs` 负责选择安装位置、核验发行包及调用启动入口。`plugins/dsh-design/src/server/review.js` 仅保留兼容导出。原 `packages/drawing-executor` 兼容导出包内执行器。T6 从 Bundle 的 [TSX 入口](../bundles/dsh-ai-design/src/client/index.tsx) 直接构建客户端，沿用宿主保存的侧栏标识。通用协议、文件核验和共享组件继续由底层包维护。H6 允许工作区链接，开发与发行共用同一份插件清单。旧 `bootstrap.mjs` 逐个生成插件和注入客户端的路径仅用于历史回归及回退，禁止与 Bundle 在同一 Profile 重复注册。

## 模块边界与通信

- **启动**。scripts/start.mjs 安装发行包，Bundle 管理宿主启停，只有官方宿主绑定回环地址。插件卸载时释放订阅、文件监听和子进程。业务包只导出方法和事件，可脱离 Web 单测。
- **请求**。客户端经宿主通道发起查询或命令。服务端插件从宿主取得身份，校验来源、会话及项目授权，再调用业务包。[H1](ai/h1.md) 已验证 ctx.webServer.register 同源路由、HTTP 命令和 SSE 快照推送。宿主 Peer 与侧栏 Session 需分别核验。
- **状态**。业务包从 task.yaml、Manifest、Handoff 重建快照。事件按项目、会话和 Run 隔离。切换会话时解除旧订阅，断线重连先取最新快照。
- **文件**。浏览器只提交成果 ID。服务端解析授权根目录、拒绝符号链接和越界路径，核对大小与 SHA-256 后经同源响应返回文件。禁止任意路径、原始 RPC 或凭据透传。
- **项目绑定**。按会话解析项目配置，不把项目路径、凭据、任务内容或 Codex 线程编进安装包。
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

[H6.2](ai/h6-2.md) 在 Bundle 的 src/tools/registry.ts 与 src/tools/reader.ts 中实现了前两个只读接口，复用原面板的授权与业务快照。[H7](ai/h7.md) 通过可选 Codex 执行器实现 drawing_request_review。[H8](ai/h8.md) 在独立测试项目开放生成、验证及应用接口。工作区正式出图沿用 H11 的用户确认流程。DSH 从受信会话上下文解析绑定和角色。模型参数不得指定项目根、线程、任意命令、角色权限或审批结论。工具即使被直接调用，业务服务仍要核验绑定、阶段和版本。

| 操作 | 输入与返回 | 执行边界 |
| --- | --- | --- |
| `drawing_get_run` | 当前绑定 → 阶段、Pack、清单版本与阻塞码 | 只读，未绑定时引导选择任务 |
| `drawing_inspect_recovery` | 当前阶段与预期版本 → 恢复条件、校验摘要、证据引用 | 调用项目已有检查，缺证据时明确返回未知 |
| `drawing_request_review` | 阶段与清单版本 → 委派记录、意见、输入摘要 | 主角色委派 Codex review 单次执行，意见与正式交接分开 |
| `drawing_generate_candidate` / `drawing_validate_candidate` | 输入版本或候选 ID → 候选引用或校验回执 | 经 Pack 路由到现有项目能力，禁止直接推进 Run |
| `drawing_apply_approved_candidate` | 候选 ID 与版本 → 执行回执 | 仅主角色可请求，服务端核实独立人工确认记录和候选哈希 |

**Codex** 由 Bundle 的 `providers/` 和 `agents/` 管理。将 H4 的固定委派拆为 DSH 工具和可取消的专业执行接口。复用 App Server 登录、线程续接、增量、审批拒绝和中断。按项目、DSH Session、Run、阶段、输入版本、角色、尝试关联 Thread 和 Turn。只回传授权材料和结构化结果。旧 Thread 保留原归属及 Desktop 续聊能力，遵守原写入锁。SDK 文本探针独立保留，默认不承担 DSH 主模型调用。

**绘图执行器** 在绑定的项目根目录按项目 AGENTS.md 执行预检，按活动 Pack 和 Skill 选择固定的 uv run 命令与类型化参数。复用原有共享成果解析、知识库绑定、CAD 工具、校验器及发布检查。以项目回执核验结果，禁止从模型文本推断成功。即使由 Codex 承担专业任务，正式状态变更仍通过项目编排器执行一次。

[发行包](../scripts/pack-bundle.mjs)预编译宿主和客户端，通过 `./executor` 导出 Python 适配器。[安装器](../deployment/manage.mjs)在独立目录核对压缩包摘要、导出与 patch，停服后更换包文件和 Profile 注册项。回退复用同一流程，保留会话及业务记录。开发入口、独立入口均使用同一个 Bundle 清单。

[安装包构建](../scripts/pack-kit.mjs)从 deployment 读取两个固定摘要、安装器源码和 npm 锁文件，直接复用 Bundle 的工作区配置解析逻辑。构建时统一文件顺序、权限、属主和时间戳。安装器取得安装目录的 SQLite 独占锁后，在临时目录核对归档、导出、侧栏与 Python 入口，切换失败时还原旧目录。启动和 `status` 会重新计算安装文件摘要。安装目录、业务项目和账号分别维护，独立 Web 进程无需仓库的 node_modules。

## 幂等、确认与恢复

1. 宿主为每次操作分配请求 ID，记录来源、会话、任务、Run、阶段、角色、输入哈希和执行方。重复请求返回在途状态或已有结果，同一 ID 携带不同输入时拒绝。
2. 对同一 Run 的变更串行处理。不同入口使用不同请求 ID 时仍须校验业务动作、预期清单版本和候选哈希，避免重复应用。只有经身份验证的用户交互可登记设计决定。候选变化后原决定失效。
3. 停止时由 DSH 向选定执行器传播取消，核对进程或线程结果。断线只恢复订阅。重启先读取项目状态和原请求回执，执行结果未知时标记待核对。迟到或过期结果保留审计记录，不能覆盖当前候选。

## 现有代码去向

| 当前路径 | 已承担的职责 |
| --- | --- |
| [bundles/dsh-ai-design](../bundles/dsh-ai-design) | [H6.1](ai/h6-1.md) 本地包、侧栏和主角色预设，Profile 加载与旧装配分开 |
| [apps/web/src](../apps/web/src) | server.mjs 启停隔离宿主，bootstrap.mjs 组装插件，选择[只读面板](../configs/patches/web-pilot.yml)或[三插件配置](../configs/patches/web-review.yml) |
| [scripts/start.mjs](../scripts/start.mjs) | 解析本机绑定、安装发行包、按工作区配置选择常驻应用 Profile 或独立审阅 Profile，再调用已安装的 Bundle |
| [Bundle 运行时](../bundles/dsh-ai-design/src/runtime/application.ts) | 装载角色和快照，启动、关闭官方 Web，核验源文件 |
| [业务编排](../bundles/dsh-ai-design/src/workflow/ceiling.ts) | 受控主角色命令、确认校验、申请去重、应用、终审、交付核验 |
| [tests/acceptance](../tests/acceptance) | 独立的正式业务验收、真实历史追溯及安装切换演练 |
| [apps/legacy-web](../apps/legacy-web) | 回退入口、双运行时、对话与导航。Workspace 委托业务包读取清单、校验 Run 和成果 |
| [plugins/dsh-design](../plugins/dsh-design/src) | 同源路由、事件、侧栏。review.js 接入只读快照、复核与取消，index.js 保留 H1 样例回归 |
| [plugins/dsh-codex-provider](../plugins/dsh-codex-provider/src) | provider.mjs 兼容导出 Bundle 的 Codex 实现。index.js 为 SDK 联调入口 |
| [plugins/dsh-drawing-agents](../plugins/dsh-drawing-agents/src) | 兼容导出 Bundle 的预设、策略加载器和委派接口 |
| [packages/server](../packages/server/src/index.ts) | 导出 projects、WorkflowService、readPinnedRun、openReview 和成果读取接口，无 HTTP、Harness 或 Codex 依赖 |
| [packages/codex-adapter](../packages/codex-adapter/src) | App Server 生成协议类型、旧适配器兼容导出与旧项目角色配置。pnpm protocol 在包内生成协议 |
| [packages/drawing-ui](../packages/drawing-ui/src) | 旧工作台和官方侧栏共用 Board、Viewer、工作流名称和样式 |
| [packages/shared](../packages/shared/src) | 共享类型、动作校验与客户端契约 |
| [tools/harness](../tools/harness) | 独立 npm 锁文件管理宿主和 SDK，llm.mjs 导出宿主安装的 LlmAdapter |
