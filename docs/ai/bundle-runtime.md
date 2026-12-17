# 统一绘图 Bundle 的运行与验收边界

[安装与切换项目](../../README.md) · [独立安装](../../releases/README.md) · [当前发行摘要](../../releases/current.json)

## 模型选择

`DSH_MODEL_PROVIDER` 接受 codex（默认）或 deepseek，适用于只读、专业复核及正式出图。Codex 主模型使用本机登录，DeepSeek 主模型使用 API Key。切换模型与启动专业委派相互独立。主模型工具回填及线程生命周期见[技术设计](../technical-design.md)。

工作区默认使用 Codex 和原有 `.dsh/application` 目录。DeepSeek 使用 `.dsh/application-deepseek`，启动前设置 `DEEPSEEK_API_KEY`，未设置时仍可打开面板。两个目录分别保存对话、授权绑定与专业线程记录。切换 Provider 需要重新启动，业务 Run 和项目文件仍由原项目管理。独立部署首次启动会记录所选 Provider，已有绑定的目录拒绝另一 Provider。

## 绘图侧栏

打开右侧「绘图工作区」，输入审阅码并选择任务。已连接后点「切换任务」可返回同一授权范围内的其他 Run。服务端按当前 Peer、会话、工作区和审阅码摘要过滤可用任务，客户端无需持久化审阅码。「新建审阅会话」创建空白聊天，不会新建业务 Run。

侧栏只展示当前会话的快照。短时断流会隐藏预览、下载与操作，自动重连只读取最新状态。另一窗口替换连接时停止自动重试。超过会话断开宽限期后，原任务按停止规则处理，恢复连接不会重新生成或重发确认。审批前请核对门店、Run、方案和清单版本，预览加载成功后才能确认。

## 会话与停止

工作区启动时恢复已绑定的绘图会话，新增同源 Run 自动创建独立会话。浏览器自行创建的空白聊天没有绘图授权。恢复绑定不会重放生成请求。

点击停止生成或归档会话会立即触发该会话的取消信号，传给主 Agent 和正在执行的工具。关闭页面时以最后一个已授权绘图面板的事件流断开为准，等待 350 毫秒允许刷新重连。其他会话和 Web 服务保持运行。

## 正式入口

1. `pnpm setup:dsh` 在本机私有目录 `.dsh` 安装锁定的 DSH 运行时。`pnpm project:bind` 从指定项目读取原始 Run 清单，生成本机绑定。默认文件为 `.dsh/project.json`，也可用 `DSH_PROJECT_CONFIG` 指定。该文件包含 source、可选 roles 和 pin。它不含凭据，仍应留在本机。
2. [部署入口](../../scripts/start.mjs)在配置 `.dsh/workspace.json` 时使用常驻应用 Profile。工作区按 Run 自动创建会话，运行中追加同源配置可以热加载。显式设置 `DSH_PROJECT_CONFIG` 时使用单 Run Profile。取得互斥锁后校验归档摘要，安装当前版本并加载已安装的 launch 模块。启动不读取验收目录、旧迁移目录或文档中的验收结果。
3. [Bundle](../../bundles/dsh-ai-design/src/runtime/application.ts)校验 Run 和 Pack、装载六个角色、生成一次启动有效的审阅码，管理 Web 子进程。只读模式创建快照并在退出后复核源文件。用户授权绑定仍按项目和会话校验。成功完成的编排器操作可以推进版本并保留会话，外部修改须重新核验。
4. [查询工具](../../bundles/dsh-ai-design/src/tools/reader.ts)返回当前阶段。无阻塞时 block 为空，全部完成时显示最后阶段。恢复检查仅在阻塞阶段运行。除基础绑定外，还需在 pin 中提供可信的 skillHash、orchestratorHash 和 receiptHash，分别对应目标设计 Skill、编排脚本和失败回执的 SHA-256。缺少这些独立证据时不会执行恢复检查。禁止从模型参数指定根目录或提供审批结论。

## 业务能力

[workflow 导出](../../bundles/dsh-ai-design/src/workflow/ceiling.ts)提供 ceilingWorkflow、registerCheckout、gate 和 claimOnce。受控宿主传入冻结项目和版本、人工决定、发行凭证、执行器及审计适配器，获得 snapshot、advance 和 verifyDelivery。通过 registerCheckout 将 advance 绑定到[主角色命令](../../bundles/dsh-ai-design/src/commands/checkout.ts)。未提供决定时只核验。已完成阶段不重放，重复申请默认拒绝。

工作区模式启用正式工具并按会话隔离 Run。单 Run 模式下默认只读，使用 `pnpm bundle:production` 可直接操作受信任的原项目。正式模式与隔离样例及旧版只读复核入口互斥。详见[正式出图](h11.md)。预设、绘图工具、专业委派、天花审批与终审逻辑随同一归档交付。具体的历史决定、临时修补、两次异常的恢复凭证、受控环境路径和跨目录转入只存在于验收端。业务适配器仍遵循天花 Pack 的阶段和产物契约，其他绘图类型需要各自的适配器。普通对话没有新增正式写权限。

## 验收入口

| 命令 | 检查内容 |
| --- | --- |
| `pnpm test` | 读取其他项目、拒绝覆盖、版本变化、会话边界、人工决定、重复申请及发行包内容 |
| `pnpm test:production:live` | 同一独立副本演练流程，使用真实主模型，会消耗账户额度 |
| `pnpm test:production` | 使用本机历史归档的独立副本、模拟模型和模拟点击，在 Chrome 中执行真实 Python 绘图并核对下载 |
| `pnpm audit:ceiling` | 历史阻塞样例及恢复证据 |
| `pnpm audit:delivery` | [已发布天花成果](../../tests/acceptance/ceiling-layout/verify.mjs)，保留原版 0.4.0 的独立核验 |
| `pnpm audit:history` | 核对本机项目索引、归档和真实 Codex 历史摘要 |
| `pnpm test:cutover:installed` | [当前发行包切换与回退](../../tests/acceptance/cutover/rehearse.mjs)，需要本机既有历史、两个样例项目、uv 和 Chrome |
| `pnpm test:bundle:install` | [独立安装及回退](../../tests/acceptance/test-install.mjs)，含模拟委派和临时 Python 绘图项目 |

旧命令 `audit:h9` 和 `test:h10` 仅保留为验收别名。历史样例的交互入口为 `pnpm pilot:bundle:web` 和 `pnpm pilot:bundle:codex`。历史出图命令禁止对已完成 Run 重放。

## 0.5.0 复验

2026-12-17 在 Node 24 和 Chrome 上完成。旧工作台仍在运行，正常的互斥检查拒绝了并发启动。为避免中断该服务，切换测试使用独立 HOME、归属索引副本、真实 Codex 只读历史和临时 Profile。两个项目分别复核 57 和 35 个源文件，重连与重启保持各自会话，回退前后历史与交付回执相同。新目录另做无密钥启动及退出检查。主模型和安装测试中的 Codex 委派使用本地替身。此轮没有重演正式生产写入，也没有在运行中的用户工作台热切换版本。
