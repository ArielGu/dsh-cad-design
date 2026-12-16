# DSH AI Design

本机 Web 工作台。使用 Node.js 24、pnpm 和已登录 ChatGPT 的 Codex CLI。默认绘图项目为相邻的 `../store-drawing-agent-project`，启动前确保该目录存在。

```sh
pnpm install
pnpm check
pnpm build
pnpm start
```

打开 [DSH 工作台](http://127.0.0.1:4317/)。开发时用 `pnpm dev` 代替构建和启动，修改服务端代码后重启进程。请在项目根目录运行命令，确保服务进程能找到 codex、uv 和所需的绘图工具。

[官方 Web 审阅入口](docs/ai/h5.md)与旧工作台互斥。切换前先结束在途操作并关闭当前服务。旧工作台仍支持多个端口。

可通过环境变量指定端口和项目根目录。多个项目使用系统路径分隔符，macOS 为冒号。

```sh
DSH_PORT=4318 DSH_PROJECTS="/path/to/design-a:/path/to/design-b" pnpm start
```

- 页面只连接本机服务，正式设计使用当前账号的 Codex 服务。选择项目后只列出该项目中由 DSH 新建并登记的 Codex 会话。Desktop 新建的会话不会出现在 DSH，DSH 新建的会话仍可在 Desktop 中打开和续聊。发送消息会消耗账号额度，工具可能修改所选项目中的文件。
- Enter 发送，Shift+Enter 换行，⌘K 或 Ctrl+K 新建会话。刷新页面会恢复当前标签页的会话，关闭标签页不会主动停止执行。需要停止时使用输入框右侧的停止按钮。
- 与 Codex Desktop 交替续聊时，请在同一个绘图项目中选择原会话。DSH 打开历史只读，发送时获取写入权，轮次结束自动释放。若 Desktop 仍占用该线程，DSH 会保留草稿并提示稍后再发。重新打开会话可读取最新历史。
- 运行中任务和待审批请求由服务进程持有。停止服务前请先结束执行。服务重启后可从历史列表恢复已保存的会话。
- 项目和模型设置由本地服务与 Codex 管理。请仅配置可信项目，不要把本机端口转发到公网。

## 架构与迁移

[目标架构](docs/architecture.md)采用 DeepSeek Harness 作为主 Agent 运行时，Codex 保留专业委派和历史线程能力，正式阶段由现有绘图项目校验及登记。当前启动方式不变。[迁移计划](docs/ai/README.md)下一步在隔离副本验证 DSH 对话调用只读工具。

## 工作区

从根目录执行 pnpm 命令。切换到新目录结构后先运行一次 `pnpm install --frozen-lockfile`，建立工作区链接。

- `apps/legacy-web` 是 `pnpm dev` 和 `pnpm start` 使用的工作台，构建输出仍在根目录 dist。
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
# dsh-cad-design
