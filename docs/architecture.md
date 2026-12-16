# DSH AI Design · 目标架构

**DeepSeek Harness（DSH）是主 Agent 运行时。** 设计师在 DSH 会话中提出需求，DSH 负责模型调用、上下文、工具选择、专业角色委派、审批和取消。Codex 保留为可委派的专业执行器。绘图项目继续定义合法的阶段转换和交付条件。

[产品设计](product-design.md) · [目录与接口](technical-design.md) · [迁移计划](ai/README.md) · [原型验证](ai/feasibility.md)

> 当前 `pnpm start` 仍启动旧工作台，正式任务沿用 Codex。[官方 Web 面板](ai/h3.md)已支持只读审阅，[阻塞复核](ai/h4.md)走固定分派。下一步在隔离环境验证 DSH 对话自主调用绘图工具。[H5](ai/h5.md) 仅完成只读切换和回退演练。

## 服务与插件

~~~mermaid
flowchart TD
  UI["官方 Web · 对话"] --> R
  Panel["dsh-design · 绘图面板"] -->|同源 HTTP / SSE| H
  subgraph Host["单一 DSH 宿主 · 绘图 Bundle"]
    R["DSH Session · 主 Agent 与专业角色"] <--> M["支持工具调用的模型 Provider"]
    R <-->|调用与结果| T["dsh-drawing-tools"]
    T --> H["dsh-drawing-service · 会话与授权"]
    H --> S["packages/server · 业务校验与请求记录"]
    S -->|委派专业任务| C["Codex 执行适配器"]
    S -->|按 Pack 执行| E["绘图 CLI 适配器"]
  end
  C <-->|线程、增量、取消| X["本机 Codex App Server"]
  E --> P["绘图项目 · Python 编排器与 Skills"]
  P --> D["Manifest / Handoff / CAD 成果"]
  D -->|核验后重建快照| S
~~~

参考 nanoMuse 的 [Bundle 装配](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/cordis.patch.yml)、[Agent Preset](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/presets/nanomuse.patch.yml) 和 [业务工具](https://github.com/nano-muse/nanoMuse/blob/main/harness/dsh-nanomuse/src/rooms-tools.ts)。在现有 workspace 上增加统一安装包，分开注册宿主服务、客户端和角色工具。以本地锁定的 DSH 0.3.0-rc.2 验证接口。首期保留 Web 和 Python CLI，Electron、MCP 可按后续需求增加。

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

仅官方 Web 监听本机端口。业务服务随宿主加载，执行器按需启动。主模型由 DSH 配置，必须支持工具调用。Codex 专业任务复用本机登录，现有文本原型尚未验证主模型的完整工具协议。缺少主模型时保留只读面板并提示配置，Codex 不可用时标明受影响的委派。旧会话保留原引擎和恢复入口，新旧工作台互斥运行，切换步骤见[迁移计划](ai/README.md)。
