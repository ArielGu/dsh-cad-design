# DSH AI Design

默认使用 DSH 官方 Web 和 [统一 Bundle](releases/current.json)。需要 Node.js 24、pnpm、npm、tar、已准备的绘图项目及角色 TOML。当前业务适配器支持天花布置图 Pack。首次在仓库根目录执行以下命令，替换示例路径和任务标识。

```sh
pnpm install --frozen-lockfile
pnpm setup:dsh
pnpm project:bind /path/to/project .codex/tasks/TASK/runs/RUN/manifest.yaml
pnpm start
```

### TypeScript 开发

[架构设计](docs/architecture.md)与[迁移计划](docs/ai/README.md)记录 T1 至 T7 的实施顺序。H12 暂停。运行 `pnpm check:bundle` 检查 Bundle 源码，`pnpm test` 运行测试，`pnpm build:bundle:verify` 构建到本地 `dist/package`。验证构建不会替换当前运行的发行包。

### 多任务常驻服务

同一来源的多个业务 Run 可以共用一个 DSH Web 工作区。先用 `project:bind` 为每个 Run 建立配置，再将配置文件名写入本机 `.dsh/workspace.json`。可参考下列示例。

```json
{"name":"ai-drawing-1","runs":["project.json","second.json"]}
```

在仓库根目录运行 `pnpm start`。默认 Codex 使用 `.dsh/application` 保存工作区、会话历史和授权后的 Run 绑定。使用 `DSH_MODEL_PROVIDER=deepseek pnpm start` 启动时，DeepSeek 使用独立的 `.dsh/application-deepseek`。两个 Profile 读取同一 Run 配置，切换回原 Provider 后复用原有会话。同一工作区已有服务时，重复运行 `pnpm start` 或 `node scripts/start.mjs` 会复用该 Provider 的现有进程，macOS 会打开浏览器。也可运行 `pnpm web:open`。如需切换发行版本或 Provider，先停止原进程再启动。服务在启动时自动为清单中的每个 Run 创建一个独立的编排会话。运行期间向 `runs` 追加同源配置也会自动建会话。重复加载或更新清单版本会保留原会话。删除配置不会终止运行中的会话，也不会删除历史。

首次使用或重启后，在右侧「绘图工作区」输入本次审阅码，选择「打开」。点击「停止生成」或归档并停止会话时，服务取消该会话的 Agent 和后台任务。关闭最后一个已授权的绘图面板或浏览器页面也会取消该任务，短暂重连有 350 毫秒宽限。请在任务运行时保持面板打开。其他会话及 Web 服务继续运行。中止不会回滚已经写入的业务成果。

工作区模式启用正式业务工具。主 Agent 仅能使用当前会话所绑定的任务。清单版本通过编排器的实际返回值推进，外部修改不会自动受信。方案须经本人确认才能正式应用。工作区配置和本机连接文件包含私有信息，请勿分享或提交。

### 独立审阅和验收

未配置工作区时，或显式传入 `DSH_PROJECT_CONFIG` 时，使用单 Run 模式。以下命令适用于该模式。

已有 `.dsh/project.json` 时直接启动。绑定命令只读取原始清单和项目索引，校验 Pack 及交接，拒绝覆盖已有配置。角色位于另一目录时传入第三个参数。切换项目用独立的配置文件。配置中的相对路径按配置文件所在目录解析。

```sh
export DSH_PROJECT_CONFIG="$PWD/.dsh/second.json"
pnpm project:bind /path/to/project-b .codex/tasks/TASK/runs/RUN/manifest.yaml /path/to/roles
pnpm start
```

打开终端打印的本机链接，在右侧「绘图工作区」输入本次审阅码。请勿分享链接或审阅码。`pnpm dev` 和 `pnpm bundle:web` 使用相同的安装产物。每个项目和 Run 有独立的 Profile。清单变化会使绑定失效，先核验新版本，再建立新配置。主对话默认调用本机 Codex App Server，需安装 Codex CLI 并使用 ChatGPT 登录。主模型消耗所选账户的额度。切换 Provider 时不自动转发历史或回退到其他账户。

| 业务模式 | Codex 主模型（默认） | DeepSeek 主模型（需配置 `DEEPSEEK_API_KEY`） |
| --- | --- | --- |
| 只读审阅 | `pnpm start` | `DSH_MODEL_PROVIDER=deepseek pnpm start` |
| 只读审阅与 Codex 专业复核 | `pnpm bundle:codex` | `DSH_MODEL_PROVIDER=deepseek pnpm bundle:codex` |
| 正式出图 | `pnpm bundle:production` | `DSH_MODEL_PROVIDER=deepseek pnpm bundle:production` |

`DSH_MODEL_PROVIDER=codex` 可显式指定默认模型来源。`--codex` 仅开启专业复核。主模型设置不改变绘图权限。

常规 Profile 支持查看进行中、受阻和已完成的 Run。阻塞证据检查需要受信任的 Skill、编排器和回执摘要。独立复核可使用 `pnpm bundle:codex`，会消耗本机 Codex 账号额度。正式写入能力由受控宿主装配，普通启动不会注册写入命令。详见[运行边界](docs/ai/bundle-runtime.md)。

## 主 Agent 正式出图

仅对受信任的天花项目使用。先绑定已通过专业校核、正在等待第 5 阶段确认的 Run。项目须已有可离线运行的 uv 环境、冻结的执行版本和有效的发布检查回执。关闭旧入口，确认所选模型已登录或配置密钥，运行 `pnpm bundle:production`。该命令使用独立 Profile，直接连接绑定的项目。

在主会话连接绘图工作区后，发送「请为当前天花方案申请正式出图」。核对门店、方案和预览后，选择「确认采用并出图」或「拒绝方案」。确认授权本次登记、应用、终审及发布。完成后在工作区下载 DXF 和 PNG。中断后先核对项目记录，禁止直接重放。下次启动请为新清单另建绑定。详见[操作与验收](docs/ai/h11.md)。

## 旧工作台与正式写入

旧线程和未接入 Bundle 的正式绘图操作仍使用 Codex。先结束在途请求，关闭 DSH 服务，等待源文件复核通过，再执行 `pnpm build && pnpm start:legacy`。打开[旧工作台](http://127.0.0.1:4317/)。开发时执行 `pnpm dev:legacy`。需要本机 Codex CLI、ChatGPT 登录、uv 和绘图工具。旧工作台可多端口运行，与 DSH 互斥。

可通过环境变量指定端口和项目根目录。多个项目使用系统路径分隔符，macOS 为冒号。

```sh
DSH_PORT=4318 DSH_PROJECTS="/path/to/design-a:/path/to/design-b" pnpm start:legacy
```

- 页面只连接本机服务，正式设计使用当前账号的 Codex 服务。选择项目后只列出该项目中由 DSH 新建并登记的 Codex 会话。Desktop 新建的会话不会出现在 DSH，DSH 新建的会话仍可在 Desktop 中打开和续聊。发送消息会消耗账号额度，工具可能修改所选项目中的文件。
- Enter 发送，Shift+Enter 换行，⌘K 或 Ctrl+K 新建会话。刷新页面会恢复当前标签页的会话，关闭标签页不会主动停止执行。需要停止时使用输入框右侧的停止按钮。
- 与 Codex Desktop 交替续聊时，请在同一个绘图项目中选择原会话。DSH 打开历史只读，发送时获取写入权，轮次结束自动释放。若 Desktop 仍占用该线程，DSH 会保留草稿并提示稍后再发。重新打开会话可读取最新历史。
- 运行中任务和待审批请求由服务进程持有。停止服务前请先结束执行。服务重启后可从历史列表恢复已保存的会话。
- 项目和模型设置由本地服务与 Codex 管理。请仅配置可信项目，不要把本机端口转发到公网。

## 架构与迁移

[目标架构](docs/architecture.md)采用 DeepSeek Harness 作为主 Agent 运行时，Codex 默认提供主模型，并保留专业委派和历史线程能力，正式阶段由现有绘图项目校验及登记。[迁移计划](docs/ai/README.md)从 H6 起在统一的 `bundles/dsh-ai-design` 中装配绘图应用。使用 `pnpm pilot:bundle:web` 启动[本地 Bundle 只读审阅](docs/ai/h6-1.md)，`pnpm test:bundle` 验证加载与恢复。

[H6.2 主会话查询](docs/ai/h6-2.md)支持通过绘图编排者查询绑定 Run 和恢复条件。使用 `pnpm test:bundle:agent` 验证本地模型替身。真实模型验收受额度限制。

[H7 六角色与独立复核](docs/ai/h7.md)已在统一包内接通。使用 `pnpm pilot:bundle:codex` 在验收项目启用本机 Codex，主对话与侧栏共享复核记录。没有可用主模型时可从侧栏发起。真实复核会消耗账号额度。使用 `pnpm test:bundle:dispatch` 运行离线委派与恢复测试。

## 工作区

从根目录执行 pnpm 命令。切换到新目录结构后先运行一次 `pnpm install --frozen-lockfile`，建立工作区链接。

- `apps/legacy-web` 是 `pnpm dev:legacy` 和 `pnpm start:legacy` 使用的工作台，构建输出在 dist/legacy-web。
- `apps/web` 装配官方 Harness Web。按[安装说明](docs/ai/harness.md)准备独立依赖后，使用 `pnpm review:web` [只读审阅探十里店 1.128.0](docs/ai/h3.md)。`pnpm test:review` 运行真实副本验收，`pnpm pilot:web` 保留合成样例回归。
- `plugins/` 存放绘图侧栏与服务端插件、Codex Provider 原型和绘图角色预设。
- `packages/` 存放 server、shared、drawing-ui 和 codex-adapter。运行 `pnpm test:server` 可独立验证业务包。

各目录职责见[技术设计](docs/technical-design.md#现有代码去向)。

## 官方 Web 的只读复核

停止其他入口后运行 `pnpm review:codex`，按[复核说明](docs/ai/h4.md)连接探十里店 1.128.0 隔离副本。点击「复核当前阻塞」会调用本机已登录的 Codex，可能消耗额度。只读复核不修改正式清单。`pnpm test:review:offline` 使用本地模拟协议，`pnpm test:review:codex` 会真实调用模型。

## 可选分析引擎

当前旧工作台默认使用 Codex。macOS 支持按项目启用 DeepSeek Harness 只读分析。安装、模型配置、受限目录与回退见[分析引擎说明](docs/ai/harness.md)。[迁移记录](docs/ai/README.md)列出测试范围。

## 绘图任务

1. 展开左侧「绘图任务」，或在右侧「工作流」选择任务、门店和 Run。默认只查看，点击已完成阶段可筛选该阶段的成果。
2. 需要继续设计时选择「关联当前会话」。发送消息会携带 Task、门店、Run 和当前清单哈希。已有会话中仅匹配到一个完整 Run ID 时自动关联，可在输入框上方解除。手动关联随会话保存在本机浏览器中。
3. 「图纸预览」支持缩放、平移、全屏和切换图片。「成果」支持搜索、查看版本与哈希、复制相对路径和下载。DWG/DXF 下载后在本机 CAD 工具打开。文本预览限 2 MiB，文件读取限 256 MiB。
4. 「提出修改意见」和「草拟确认回复」仅生成输入草稿，核对后再发送。实际进度由项目编排者更新，DSH 不直接修改 Run。

## 验证

`pnpm test` 运行单元及客户端契约测试。`pnpm test:web` 构建后使用本机 Google Chrome 和模拟协议进程验证刷新、跨标签页审批、输入及中断，无需调用模型。真实联调方式见[阶段计划](docs/phase-1.md)。

[产品设计](docs/product-design.md) · [技术设计](docs/technical-design.md) · [总体架构](docs/architecture.md)
## 发行与交付

[独立安装指南](deployment/README.md)涵盖多任务启动、升级、回退和卸载。`pnpm pack:kit` 校验 [当前版本](deployment/current.json) 和 [回退版本](deployment/previous.json)，在 `releases/kit/` 生成含两版 Bundle 的安装包和 SHA-256 文件。构建前需在 `releases/` 提供对应的历史 tgz，安装前请用可信发行记录核对安装包摘要。

`pnpm test:bundle:install` 使用本机工作区前两个 Run 的副本和历史恢复样例，在临时目录验证安装、升级、回退与重装。另行设置 `DSH_REHEARSAL_SNAPSHOT` 指向本机审批前的隔离样例目录名，运行 `pnpm test:bundle:delivery` 在仓库外用模拟模型和模拟确认验证 Python 正式出图。详见 [T7 验收](docs/ai/README.md)。

[H9 正式业务验收](docs/ai/h9.md)已完成探十里天花 R0001 的确认、应用、终审和门店交付。执行 `pnpm audit:delivery` 只读核对正式成果。原来的 `pnpm audit:ceiling` 仍用于检查 H5 的失败基线。
