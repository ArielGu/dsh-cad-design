# DSH AI Design 独立安装

安装包包含锁定的 DSH 依赖清单、管理程序、当前版本和一个可回退版本。需要 Node.js 24、npm、tar 和 uv。首次安装需能从 npm 缓存或软件源取得依赖。绘图项目、已验证的 Python 环境、角色配置及模型凭据由部署环境提供。不要将项目或凭据打入安装包。

核对发布方提供的安装包 SHA-256，解压至新的私有目录，在该目录执行以下命令。

```sh
npm ci --ignore-scripts --no-audit --no-fund
node manage.mjs install current
node manage.mjs status
node manage.mjs start --workspace /absolute/path/workspace.json --production
```

工作区文件示例

```json
{"name":"ai-drawing-1","runs":["task-a.json","task-b.json"]}
```

每份任务配置由项目绑定工具生成，包含 source、可选 roles 和 pin。相对路径从配置文件所在目录解析。同一工作区的任务必须来自相同项目和角色目录。每个 Run 独立绑定一个会话。生产模式允许写入项目，请先确认部署目录和项目配置正确。发布须在侧栏查看方案并人工确认。请保管好本机地址中的访问令牌和审阅码。

单 Run 只读审阅可在另一安装目录中执行以下命令。pin.json 仅含任务配置的 pin 对象。

```sh
node manage.mjs start /absolute/path/project /absolute/path/roles --pin pin.json
```

默认主模型使用本机 Codex CLI。DeepSeek 使用 DSH_MODEL_PROVIDER=deepseek 和 DEEPSEEK_API_KEY。不同 Provider 请使用独立安装目录。

## 升级、回退和卸载

先正常停止宿主。保持安装目录、项目绝对路径、工作区名称和 home 目录不变。新版安装包应在核验后解压至原目录，依赖清单变化时重新执行 npm ci。以下命令按需单独执行。

```sh
node manage.mjs install current
node manage.mjs install previous
node manage.mjs status
node manage.mjs uninstall
```

status 检查已安装文件并显示版本与归档摘要。升级和回退后用原命令启动，核对会话、历史及清单版本。卸载保留 Profile、会话及业务记录。回退软件不会撤销项目写入或重新执行历史审批。
