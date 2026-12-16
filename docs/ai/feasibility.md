# Harness 生态复用验证

> 历史选型与实验记录。当前以 [DSH 主 Agent 架构](../architecture.md) 为准。

2026-12-16 · Node 24.24.0 · Harness 0.3.0-rc.2 · Codex CLI 0.148.0

**建议先复用官方 Web 扩展和角色配置，保留 Codex 执行绘图工具。** 本文记录 H0，当前 Web 脚本已扩展到 [H1 双会话验收](h1.md)。三项实验独立运行。官方 Web 和 SDK 使用不同的临时 Profile，尚未串成生产链路。现有工作台默认配置不变，未修改正式 Run。

## 官方 Web 能承载现有绘图面板

在官方 web Profile 用 patch 加载[客户端插件](../../plugins/dsh-design/src/client/index.jsx)，通过 sidebarRightTabs 和 slots 挂载现有 Board、Viewer。Chrome 实测打开右栏、查看 2/7 受阻状态、加载 PNG、缩放至 125% 再恢复、从阶段成果返回预览。关联会话及提交修改按钮均禁用。

![官方 Harness Web 右侧栏中的模拟图纸](harness-web-pilot.png)

项目、阶段和图片均为合成数据。脚本临时打包组件并使用宿主模块加载器，样式限定在面板内。升级 Harness 时需复测模块加载及插槽。

## 六个绘图角色可转为 Harness 预设

[验证脚本](../../scripts/pilot-agents.mjs)读取相邻绘图项目的 TOML，将 name 映射为预设 ID，developer_instructions 映射为 persona，模型名移除 openai. 前缀。每次注册全组预设，逐个指定默认角色，在独立 SDK 会话检查模型请求包含对应的完整指令、模型匹配且未声明 Harness 工具。

review、generation、export、project-orchestrator、reference-learning、target-adaptation 共 6/6 通过。该组使用本地固定回执，只证明角色选择和指令传递。未迁移 Skills、权限策略、父子 Agent 调度或阶段交接。角色提示词不能替代文件权限。

## Codex 可以执行受限的 Harness 文本请求

真实路径为 SDK 的 sdk-preset → [自定义 LlmAdapter](../../plugins/dsh-codex-provider/src/index.js) → 现有 CodexAdapter → Codex App Server。复用本机 ChatGPT 登录，未另配 API Key。核对只读工作目录、模型 gpt-5.6-sol 和推理强度 xhigh。

- 第一轮使用 review 指令模拟输入 revision 校验缺失。Codex 判定 FAIL，并答复无权修改 manifest。这是回答检查，未尝试写文件。
- 关闭 SDK 和 App Server 后，按同一 Harness Session 恢复原 Codex Thread。第二轮未重发随机校验码，Codex 准确返回原值。
- 初测只看最后一条 user 消息，误传了 Harness 追加的系统提醒。修正后仅接受上次回复之后唯一带测试标记的输入。生产接入需要明确消息来源并去重。

桥接只转交角色指令和本轮测试文本，等 Codex 完成后一次性返回结果。没有映射通用上下文、实时增量、工具调用、审批和用量。未验证计费归属，也没有证明 Codex 能作为通用模型直接驱动 Harness 工具循环。

## 复现

在工程根目录按[安装说明](harness.md)安装独立依赖。Web 测试需要本机 Chrome，角色测试需要相邻的 store-drawing-agent-project。最后一条命令会通过已登录的 Codex 发起两轮真实请求，可能消耗额度并留下测试线程。

```sh
pnpm pilot:web
pnpm pilot:agents
pnpm pilot:codex
```

## 端到端验收目标（H4，已完成只读验证）

[H4 记录](h4.md)说明当前消息来源、去重、流式返回和验收范围。上文保留 H0 历史实现。

前置工作为 H1 宿主通信、H2 业务包提取和 H3 真实数据接入，详见[迁移计划](README.md)。

用隔离副本做一次端到端只读审查。官方 Web 切换会话后只读取对应 Run，review 通过 Codex 返回带阶段和输入版本的意见。重启后核对线程、历史、成果和清单哈希，验证取消及越权拒绝。通过后再决定是否替换现有 Web。写入、人工审核和版本检查继续由原绘图流程控制。
