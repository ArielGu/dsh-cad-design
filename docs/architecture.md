# DSH AI Design · 目标架构

**DeepSeek Harness（DSH）是主 Agent 运行时。** 设计师在 DSH 会话中提出需求，DSH 负责模型调用、上下文、工具选择、专业角色委派、审批和取消。Codex 是默认模型 Provider，也可作为独立的专业执行器。DeepSeek 为可选主模型。绘图项目继续定义合法的阶段转换和交付条件。

[产品设计](product-design.md) · [门店施工图工作流提案](store-workflow.md) · [目录与接口](technical-design.md) · [迁移计划](ai/README.md) · [原型验证](ai/feasibility.md)

## TypeScript 应用与 Python 绘图

[迁移计划](ai/README.md)将 T1 至 T7 放在 H12 恢复之前。DSH 继续托管一个常驻 Web 服务。每次启动使用所选 Provider 独立的应用 Profile。工作区配置指定项目名，当前部署使用 `ai-drawing-1`。每个绘图任务都有自己的主 Agent 会话。运行中的应用与源码构建分离，安装版本以[发行摘要](../releases/current.json)为准。

| 边界 | 负责内容 | 约束 |
| --- | --- | --- |
| DSH 宿主 | 工作区、会话、Agent 调度、停止生成 | 使用原生 Session ID。关闭单个任务时保留 Web 和其他任务 |
| Bundle 的 TS / TSX 模块 | 角色与工具注册、授权、人工确认、任务取消、阶段调用、UI | 同一套服务供对话和侧栏调用。Provider 无权变更业务权限 |
| TypeScript 执行适配层 | 固定命令、参数和环境，传递取消信号，校验回执 | 只接受受信绑定和 Pack 允许的操作。Python 进程与后代按任务回收 |
| Python 绘图项目 | CAD 解析、空间识别、几何运算、方案生成、专业校核和业务登记 | 保留现有 CLI、算法、Skill、项目数据与版本指纹。以 Manifest 和 Handoff 核对结果 |

工作区按项目来源、任务 ID 和 Run ID 建立持久映射。配置新增 Run 时创建会话，重启和清单版本推进复用会话。恢复绑定后仍需本次所有者授权。停止生成、归档并停止或最后一个授权面板断开后，取消信号只作用于所属会话。已落盘的业务结果留待核验，禁止自动重放。

T1 给入口、专业角色和只读查询建立类型约束。T2 将 Web 进程、工作区和会话管理迁入 Bundle。工作区以项目、任务和 Run 的组合标识会话，版本推进保留会话 ID。每个会话独立取消，Web 的生命周期由应用管理。T3 将模型适配、专业预设和委派恢复迁入 Bundle。DSH 持有主会话历史，Codex 主推理每步使用临时只读线程，专业线程按委派范围续接。T4 将 Run 绑定、成果访问和工具参数校验集中到 Bundle。会话从宿主获取项目身份，文件读取和阶段调用都受绑定版本约束。T5 将阶段编排、人工确认、回执核验和 Python 子进程管理迁入 Bundle。Python 项目继续执行绘图算法和项目规则。T6 将同源侧栏迁入 Bundle，复用 Board 和 Viewer。任务切换打开已绑定的 DSH 会话，进度、预览和确认随会话切换。见[技术设计](technical-design.md)。正式业务入口与 `tests/acceptance` 分开。单 Run 只读审阅、隔离验收与旧工作台回退保留各自入口。

## 服务与插件

~~~mermaid
flowchart TD
  UI["官方 Web · 对话"] --> R
  UI --> Panel
  subgraph Host["单一 DSH 宿主"]
    R["DSH Session · 主 Agent 与专业角色"] <--> M["主模型 Provider · Codex 默认 / DeepSeek 可选"]
    subgraph Bundle["dsh-ai-design Bundle"]
      Panel["client · TSX 绘图面板"] -->|同源 HTTP / SSE| H
      Presets["主角色与专业角色预设"]
      T["tools · 原生绘图工具"]
      T --> H["runtime / server · 会话与授权"]
      H --> S["project / workflow · 业务校验与请求记录"]
      S -->|委派专业任务| C["Codex 执行适配器"]
      S -->|按 Pack 执行| E["executor · Python CLI 适配器"]
    end
    Presets --> R
    R <-->|调用与结果| T
  end
  C <-->|线程、增量、取消| X["本机 Codex App Server"]
  E --> P["绘图项目 · Python 编排器与 Skills"]
  P --> D["Manifest / Handoff / CAD 成果"]
  D -->|核验后重建快照| S
~~~

参考 nanoMuse 的 [Bundle 装配](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/cordis.patch.yml)、[Agent Preset](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/presets/nanomuse.patch.yml) 和 [业务工具](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/src/rooms-tools.ts)。在现有 workspace 上增加统一安装包，分开注册宿主服务、客户端和角色工具。以本地锁定的 DSH 0.3.0-rc.2 验证接口。首期保留 Web 和 Python CLI，Electron、MCP 可按后续需求增加。

## 统一 Bundle 的演进

从 H6 起，`bundles/dsh-ai-design` 是绘图应用唯一的装配入口。沿用 nanoMuse 的[包声明](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/package.json)与分层 patch 方式。官方 Web 加载一个包，包内注册独立插件。DSH 提供运行时，现有 workspace 维护实现，绘图项目、模型凭据和 Codex 历史保留在包外。

- **H6** 通过本地 Bundle 加载侧栏、共享服务、主角色和两个只读工具。主会话与面板在同一隔离 Profile 验证。
- **H7** 在该包内补齐六个角色及 Codex 专业委派。未启用 Codex 时仍可使用 H6 的查询能力。
- **[H8](ai/h8.md)** 同一包内的 Python 执行器负责正式项目的只读恢复核验。在独立测试项目中，面板和主角色共享候选生成、校验与应用记录，人工确认通过侧栏单独登记。发行包脱离开发工作区运行，升级、回退和重装保留同一 Web Profile。
- **[H9](ai/h9.md)** 使用 H8 发行包与独立 Profile 的主角色命令，在已锁定的项目版本中续办人工确认、CAD 应用、机器终审和正式发布。常规入口不装载 H9 写入命令。

[技术设计](technical-design.md#统一-bundle-装配)规定包内模块和 Profile 的边界。原 H3/H4 装配路径保留用于对照及回退。

## 谁决定下一步

| 决策 | 负责人 | 依据 |
| --- | --- | --- |
| 如何理解需求、调用工具、委派与汇总 | DSH 主 Agent | 主会话、当前角色 Preset 与可用工具 |
| 当前阶段允许谁做什么 | DSH 中的 project-orchestrator 角色与绘图服务 | 当前 Pack 的 operator、profile、Skill 绑定和项目权限，服务端每次复核 |
| 怎样完成一次专业任务 | 被选中的 DSH 专业角色或 Codex 执行器 | 限定的输入、输出和权限。一次委派只选一个执行方 |
| 什么结果可以登记、应用和交付 | 绘图项目的编排脚本和校验器 | Manifest、校验回执、人工决定、交接及发布规则。只有 project-orchestrator 可请求正式推进 |

DSH 保存对话和委派关系。Codex 适配器保存外部线程与执行回执。绘图项目保存正式事实。会话关闭、模型回复、线程完成都不会自行改变 Run。业务包只保存关联和操作记录，重启后从项目重建业务快照。

## 从会话到交付

1. 绑定项目、Task、门店和 Run，校验根目录、Pack 与清单版本。普通讨论无需创建 Run 或 Codex Thread。
2. 设计师询问“天花为什么阻塞”时，DSH 通过原生工具取得阶段、阻塞码和核验过的证据摘要。面板使用同一服务。若要求独立复核，可委派 Codex 并将意见返回主会话，标明输入版本和来源。
3. 正式设计按 Pack 选择阶段操作者。专业角色产出候选或校验意见，主角色通过受控工具请求项目编排器验收。业务服务读取最新清单和交接，再向面板推送快照。
4. 设计师确认指定候选后，服务端再次核对版本、哈希和校验结果。工具授权、设计确认和正式应用分别记录。终审和发布检查通过后才展示正式交付。
5. 中断后先恢复 DSH 会话关联，再核对在途请求、外部线程、项目检查点和回执。结果未知时暂停相关写操作，禁止自动重放或切换执行器重试。

天花布置图依次经过数据准备、天花分析、方案设计、设计校核、人工确认、应用设计、最终校核。其他图种遵循各自的 Pack。

## 部署边界

[独立安装包](../deployment/README.md)包含当前及回退 Bundle、锁定的 npm 依赖清单和独立管理程序。安装目录的 `home` 保存工作区、DSH 对话与任务绑定。升级与回退更换 Profile 中的包及注册项，绘图项目、审批、交付回执与 Python 环境仍由项目管理。软件回退不会撤销业务写入。

仅官方 Web 监听本机端口。业务服务随宿主加载，执行器按需启动。主模型由 DSH 配置。Codex 主模型每步使用短期只读线程，DSH 保存上下文并调度工具。独立复核使用可恢复的专业线程。两者复用本机登录，互不继承工具权限。缺少主模型时保留只读面板并提示配置，Codex 不可用时标明受影响的委派。旧会话保留原引擎和恢复入口，新旧工作台互斥运行，切换步骤见[迁移计划](ai/README.md)。
