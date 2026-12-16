# 第一阶段 · 运行现有绘图项目

目标是在官方客户端关闭时，设计师通过浏览器打开本机 DSH 工作台，使用本机 Codex 和已有 ChatGPT 登录，完成一次真实的天花布置图任务。保留现有项目目录、原生多 Agent 和唯一调度者 project-orchestrator。DSH 只读观察业务状态。

工作台交互见[产品设计](product-design.md)，框架选型、目录结构与进程边界见[项目技术设计](technical-design.md)。

本文保留 Codex 单引擎阶段的实施与验收记录。后续工作见[Harness 宿主架构](architecture.md)和[迁移步骤](ai/README.md)。

## 实施与验收

1. **M1 运行时**。无 UI。握手后检查登录、额度、可用模型。在绘图目录创建 Thread，验证真实流式回复、只读工具、审批往返、项目 Agent 委派、中断、进程重启与会话恢复。测试不分配绘图 Run。
2. **M2 本地 Web 工作台**。用 Vite 构建 React 页面，Node.js 服务通过 HTTP 和 SSE 提供统一接口。实现项目选择、登录、模型选择、会话列表、流式对话、工具日志、用户输入、审批和停止操作。验证刷新重连后可继续对话、恢复待审批请求，且不会重复发起任务。
3. **M3 绘图工作台**。关联 Task 和 Run，分开展示实时执行事件与已验收阶段。预览现有图片和文件，将设计师反馈交回编排 Agent。验证等待审核时不会误报完成。
4. **M4 端到端出图**。选择具备墙体定位等上游交付的授权门店，完成天花方案、预览、修改、人工确认、生成与终审。重启后核对正式产物和版本。

**可迁移性验收**。Web 构建与运行无需安装 Electron。用同一套接口测试验证 Web 客户端和内存测试替身的发送、订阅、取消订阅、审批与中断行为。检查 React 组件和业务模块没有直接依赖具体通信层。

本阶段不迁移 Skill，不接管阶段调度，不实现 CAD 矢量编辑。总体职责见[架构设计](architecture.md)。

## M3 本地验证

`pnpm test` 覆盖清单和交接记录校验、同名 Run 的歧义、监听更新、上下文传递和过期版本拒绝。`pnpm test:web` 在临时项目中验证预览、下载、关联恢复与审核状态，不修改真实门店数据。真实项目的只读检查包括切换两条运行、阶段筛选、全屏预览及 DXF 下载。正式写入与出图留给 M4。

## M2 本地验证

[启动与配置](../README.md) · [工作台入口](http://127.0.0.1:4317/)

- `pnpm test` 包括 Web 与内存客户端共用的接口测试。`pnpm test:web` 通过本机 Chrome、真实 Node 服务和模拟 Codex 进程验证刷新、审批、重复答复、补充输入与中断。
- 真实账号验证使用已有 ChatGPT 登录，在绘图目录执行只读命令。页面刷新后检查原始消息只有一条，工具结果和模型回复仍可见，并在下一轮验证停止。
- 首期保留 Codex 作为会话记录来源。标签页刷新可恢复选中的会话，在服务重启后可从历史记录重新进入。运行中的审批仅保存在本机服务内存中。

## M1 本地验证

在 DSH 根目录使用 Node 24 和 pnpm，确保 PATH 中有已通过 ChatGPT 登录的 Codex CLI。初次联调使用 CLI 0.148.0。

```sh
pnpm install
pnpm check
pnpm test
pnpm test:codex
pnpm test:approval
pnpm test:profile
```

- `check` 先用本机 CLI 生成协议类型，再执行类型检查。生成目录不入库。单元测试使用模拟进程。
- 真实联调会消耗 Codex 额度。`test:codex` 在相邻的 `../store-drawing-agent-project` 创建可恢复的只读会话，可在命令后追加其他绘图项目路径。测试读取 AGENTS.md 并验证重启恢复和中断，不产生业务 Run。
- `test:approval` 使用临时会话，请求执行一条打印数字的命令，自动拒绝审批并检查返回状态。
- 默认从 `model/list` 选择模型。若本地默认值与账号权限不匹配，可用环境变量 `DSH_MODEL` 显式指定可用模型。联调不修改项目或用户的 Codex 配置。

### 自定义角色兼容性

App Server 能加载绘图项目的 AGENTS.md。抽查历史项目会话中的 22 次子任务调用，均通过 message 传递任务，没有使用 agent_type。当前运行时的原生角色字段可能为空。DSH 分开验证以下能力。

| 命令 | 验收内容 |
| --- | --- |
| `pnpm test:agent` | 普通子任务。兼容 spawnAgent 和 subAgentActivity 两种启动事件，直接检查子会话归属及回复 |
| `pnpm test:profile` | 读取 review.toml，在独立只读 Thread 中加载角色指令，核对模型、推理强度和角色职责 |
| `pnpm test:delegation` | 让主会话按 TOML 拼出的参数委派，通过子会话核对审查目录。消息委派不能保证与开发者指令同等的优先级 |
| `pnpm test:role` | 严格检查原生 agentRole。当前环境未通过，保留作为兼容性探针 |

模型 ID 先精确匹配，再尝试去除 openai. 前缀。模型或推理强度不可用时停止。独立 Thread 由 DSH 标记 projectRole，保留服务端返回的 agentRole。六个角色均已验证只读启动，尚未接管正式 Run 或验证出图。

## M4 探十里店验证记录

2026-12-16，使用 `shoushiming-project` 下的 `tanshili--ceiling-layout--r0001`。原项目已切换至 1.129.0。本次在隔离副本中恢复 1.128.0，复用原 Run 和前两阶段成果。504 个发布依赖和冻结执行身份匹配，发布回归通过 1,537 项，未选中 1 项。

DSH 通过编排器恢复执行。第 3 阶段复用同一输入与执行身份的生产回执，收银台及洗墙灯存在 7 项校验问题，后厨灯具存在 2 项。未打包，未进入方案复核、人工确认、出图或终审。证据位于隔离 Run 下的 `artifacts/target/ceiling_design-c851cb30312366a0/execution.json` 和 `logs/design_target_ceiling/failure.v002.json`。

工作台读取清单的 `production_block`，展示锁定版本和阻塞原因。存在阻塞时隐藏确认入口，历史记录不影响恢复。后续须先解决布局约束并通过项目校验，再继续 M4 验收。
