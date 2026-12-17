# 门店施工图工作流设计

设计提案，2026-12-17。实施进度见[分步计划](ai/store-workflow-plan.md)。当前运行行为见[目标架构](architecture.md)和 [Bundle 运行边界](ai/bundle-runtime.md)。

## 用户旅程

用户新建门店目录，分别上传原始框架图和平面布置图，选择「创建并开始生成」。系统按固定顺序执行九项任务。每张图完成专业校核后停在人工审核页。用户可以提出修改、重新生成、通过并暂停，或通过并继续。第九张图验收交付后，用户可下载整套施工图和版本清单。

工作台分三栏。左侧显示门店资料、九张图纸的状态和已交付数量。中间展示当前版本的预览、CAD 文件和版本对比。右侧显示当前任务的独立会话、校核结果、审核意见和操作按钮。切换图纸只切换视图，历史版本只读。待补资料、待审核、执行受阻和已暂停分别展示原因和下一步操作。

## 系统边界

| 层级 | 职责 |
| --- | --- |
| 门店项目 | 默认一个门店施工图项目对应一个 Task，保留现有 Store ID。一个工作流实例固定一份模板版本和输入版本 |
| 门店编排 | Bundle 中新增 Store Workflow Engine。由程序决定顺序、审核、暂停、依赖校验与恢复。每个门店同时最多执行一项任务 |
| 图纸任务 | 每张图是一个逻辑步骤，每次生成对应独立 Run、DSH Session 和全新模型上下文。修改或重新生成分配新 revision |
| 专业执行 | Python 项目按 Pack Manifest 规划阶段、调用专业能力、接受 handoff、校核和交付。保留各 Pack 内部的人工确认要求 |

当前 Bundle 的正式业务适配集中在天花图。复用 [Run 绑定](../bundles/dsh-ai-design/src/runtime/workspace.ts)、[输入登记](../bundles/dsh-ai-design/src/project/intake.ts)、[确认机制](../bundles/dsh-ai-design/src/workflow/gate.ts)和[天花出图](../bundles/dsh-ai-design/src/workflow/ceiling.ts)。新增的门店模板、九步调度、通用适配器和后台运行均为规划能力。

## 执行顺序与输入依赖

模板建议放在 `configs/workflows/store-construction-v1.yaml`。步骤数组决定执行顺序，依赖字段只描述实际需要的成果。所有步骤默认要求人工审核、全新上下文和串行执行。下表使用门店步骤 ID，适配器负责映射到 Python 编排器支持的参数和 Pack 输入角色。

| 序号 | 图纸 | 步骤 ID | 专业 Pack | 主要输入与检查 |
| --- | --- | --- | --- | --- |
| 01 | 天花布置图 | `ceiling` | `ceiling_layout_pack` | 平面布置图、空间识别。首轮不依赖后续墙体图 |
| 02 | 新建墙体图 | `wall_positioning` | `wall_positioning_pack` | 框架图、平面布置图、已确认的识别范围，校验双图配准 |
| 03 | 地面铺设图 | `flooring` | `flooring_layout_pack` | 平面布置图、02 正式墙体成果及交付回执 |
| 04 | 平面插座布置图 | `mep_points` | `mep_point_layout_pack` | 平面布置图、设备识别，产出共享桥架网络 |
| 05 | 平面弱电布置图 | `low_voltage` | `low_voltage_layout_pack` | 平面布置图、设备信息，按需复用 04 桥架 |
| 06 | 平面给水布置图 | `water_supply` | `water_supply_layout_pack` | 平面布置图、设备及给水点位 |
| 07 | 平面热、净水布置图 | `hot_purified` | `water_supply_layout_pack` | 平面布置图、设备及 06 已验收的共用点位 |
| 08 | 平面排水布置图 | `drainage` | `drainage_layout_pack` | 平面布置图、设备及空间信息 |
| 09 | 顶面照明图 | `lighting_circuit` | `lighting_circuit_layout_pack` | 01 最终天花 CAD、DXF 和终审结果，04 已接受桥架、空间语义及平面布置图 |

**给水拆分是九步流程的前置改造。** 当前给水 Pack 共同导出两张图。计划保留一个 Pack，增加两个独立执行变体，分别定义阶段、审核候选、导出槽位、终审和交付回执。06 只发布给水成果和共用数据。07 在 06 获批并交付后才创建 Run，独立设计热净水图。现有联合交付模式需兼容历史 Run。

两张 CAD 是用户的起始资料。当前天花登记入口仅接收 DXF，上传层需增加 DWG 标准化，保留原件和转换记录。若专业阶段无法可靠确定识别范围、配准控制点或设备信息，应列明缺项并暂停，让用户在当前步骤补充确认。

## 数据与目录

用户目录按「00 原始资料」、01 至 09 图纸名称、「审核记录」和「最终交付」组织。界面和下载包按清单生成目录，底层沿用绘图项目存储。

```text
.codex/tasks/<task-id>/
  task.yaml
  asset-store/<store-id>/           原始资料及版本
  workflow/<workflow-id>/           新增
    workflow.yaml                   固定的模板、门店、输入引用
    state.json                      当前步骤、活动 Run、版本、暂停标志
    events.jsonl                    调度、审批、恢复事件
    reviews/                        按步骤和版本保存审核决定
  shared/<store-id>/                共享成果及回执
  runs/<run-id>/                    manifest.yaml、artifacts、handoffs、logs、tmp
.codex/stores/<store-id>/deliverables/index.yaml
```

工作流事件记录门店级决策，快照可重建。专业阶段以受信 Run Manifest 为准，交付以索引、验收回执和文件哈希为准。恢复时三者若不一致，先阻断调度并核对已发生的写入。

## 全新上下文与成果传递

宿主按步骤分配 Run，创建空白 DSH Session，禁止复用上一步的模型线程、消息、摘要或工具记录。上下文构建器按当前 Pack 的输入白名单生成任务说明。下例展示第 03 步的逻辑引用，实际执行时还需解析对应版本、哈希及回执。

```yaml
step: flooring
context: fresh_per_drawing
inherit_history: false
inputs:
  target-floor-plan-source: assets.floor_plan
  target-new-wall-source: steps.wall_positioning.accepted_wall
  wall-delivery-receipt: steps.wall_positioning.delivery_receipt
```

- 仅向 Agent 开放当前 Run 的受控工具。宿主验证项目、门店、资产角色、版本及 SHA-256，拒绝跨店引用和模型指定的任意路径。
- CAD 标准化、空间与设备识别按现有共享机制精确解析和发布。只引用已验收成果，禁止扫描其他 Run 的临时目录或读取未批准的上游草案。
- 返工创建新 Run 和空白会话。只额外提供该图指定的旧版候选及结构化修改意见。原审批不能授权新版本。
- 同一 Run 内的视觉迭代、基础设施重试和检查点恢复遵守 Pack 的执行契约。服务重启不创建重复任务。

## 人工审核与状态推进

```mermaid
flowchart LR
  A[待执行] --> B[准备输入] --> C[生成与专业校核] --> D[待人工审核]
  D -->|修改或重新生成| E[新版本与新会话] --> B
  D -->|本人确认| F[正式出图与终审] --> G[核验交付]
  G -->|通过并暂停| H[暂停]
  G -->|通过并继续| I[下一步或整套完成]
  H -->|恢复并核验| I
```

审核记录绑定工作流、步骤、Run、Manifest 版本、候选与预览哈希、审核人、时间、决定和意见。用户确认后只允许消费一次。专业 Pack 已有的本人确认若覆盖同一候选和授权范围，可合并展示。其他强制审核点继续保留。

只有人工批准、专业校核、正式出图、终审和交付验证均已通过，才允许调度下一步。若最终成果与确认方案出现实质差异，重新展示候选并请求审核。失败进入受阻状态，保存阶段、原因和恢复入口。进度只统计已验证且仍有效的交付。

## 执行接口与恢复

Bundle 建议增加 `store/` 管理门店资产，`store-workflow/` 管理状态、调度、依赖和审核，`adapters/` 封装各专业差异。统一适配器提供 `preflight → prepare → execute → getReview → publish → verify` 和 `recover`。只有当前步骤可创建 Run，后续步骤仅显示计划。

- **重复请求**。按门店加执行锁，按工作流、步骤、修订号记录创建请求。审批以决定 ID 和预期版本去重。崩溃后先核对已分配 Run 和交付回执，再决定是否补做未完成操作。
- **关闭页面**。现有普通会话最后一个授权面板断开会取消任务。门店模式计划单独增加受控后台生命周期，保留显式停止、授权失效和服务退出处理。重启后按宿主要求重新授权。
- **变更上游**。保存每张图实际消费的版本。替换墙体图后将依赖旧墙体的地面图标为 `stale`，沿实际依赖传播。可选桥架只有被使用时才建立依赖。保留历史，待受影响图纸重新验证或再生成后再交付整套。
- **整套交付**。检查九项有效审核与交付记录，生成按序命名的 CAD、预览及版本清单。缺失、过期或哈希不符时禁止标记整套完成。
