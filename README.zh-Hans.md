# pi-roam-cliproxyapi-provider

[English](./README.md) | **简体中文**

为 **Pi Roam** 添加原生模型提供商。连接 [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) 后，模型自动出现在会话的模型选择器中，无需手写 `models.json`。支持流式对话、工具调用、图像输入、推理等级和服务等级。

## 安装

需要 Pi Roam 1.10 或 1.11，以及已启动、可从 Pi Roam 主机访问的 CLIProxyAPI。插件不启动代理服务。

1. 以 Pi 所有者身份打开 **Settings → This Pi → Plugins → Add plugin**。
2. 输入插件来源 `npm:pi-roam-cliproxyapi-provider`，安装并启用 **pi-roam-cliproxyapi-provider**。
3. 在需要使用模型的工作区打开 **Settings → + New → Model provider → CLIProxyAPI**。在 Global 创建会让下级工作区也能使用该提供商。
4. 填写服务器地址，点 **Sign in**，输入 CLIProxyAPI 的 API Key，点 **Continue → Make**。创建时会验证密钥并拉取模型。
5. 在会话的模型选择器中选取刚创建的提供商和模型。可在提供商的设置中刷新列表、更换密钥或设置服务等级。

若已安装 `pi-roam` 命令，也可以用以下命令代替前两步：

```sh
pi-roam plugin install npm:pi-roam-cliproxyapi-provider
```

如需跟踪 GitHub 默认分支而非 npm 发布版，可使用 `git:github.com/ipfans/pi-roam-cliproxyapi-provider` 作为插件来源。本地开发时，改为在项目根目录运行 `pi-roam plugin install "$PWD"`。插件直接以源码加载，无需编译。修改源码后在 Plugins 页点 **Apply**。

## 地址和接口

默认值为 `http://127.0.0.1:8317`。也可填 `127.0.0.1:8317`、以 `/v1` 或 `/backend-api` 结尾的地址，或带反向代理路径前缀的地址，如 `https://gateway.example/cpa/v1`。后者的根路径是 `https://gateway.example/cpa`。

| 用途 | 根路径下的接口 |
| --- | --- |
| 模型发现和刷新 | `GET /v1/models?client_version=pi` |
| 聊天、图像输入和工具调用 | `POST /backend-api/codex/responses`（SSE） |
| `supports_decisions` 分类模型 | `POST /v1/decisions` |

请求使用 `Authorization: Bearer …`。请只连接可信网关，非本机服务建议用 HTTPS。地址不允许内嵌凭据、查询参数或片段；请求不跟随重定向。密钥由 Roam 的 Auth 和 Secrets 管理，模型缓存只保存模型元数据。每个提供商有独立的地址、凭据和服务等级。为避免把已有密钥发到其他服务器，换地址请新建提供商。

## 行为与排查

- 支持 `models`、`data` 和数组形式的列表。按 `slug` 或 `id` 去重；隐藏聊天模型不显示，Decisions 模型只供分类工具使用。推理等级、图片输入、上下文、输出上限和语法工具能力由目录决定。
- 再次打开时先使用已保存的目录。提供商使用期间每 4 小时刷新，后台失败后 10 分钟重试。失败时保留原有列表；有效的空列表会清空模型。可随时在设置中点 **Refresh models**。
- 服务等级默认 **标准**。**Fast** 和 **Ultra Fast** 仅对声明了非空 `service_tiers` 的模型发送 `priority` 或 `ultrafast`，可能增加费用。价格仅参考 Roam 内置的 OpenAI、Anthropic、Google 同名模型，无法匹配时显示 0，不代表免费。
- **401 / 403**：检查地址，用 **更换 API 密钥** 重新验证。创建失败时重新登录后再创建。**可以列出模型但聊天返回 404**：检查反向代理是否转发了 `/backend-api/codex/responses`，只有 `/v1/chat/completions` 的服务不适用。

## 实现与验证

仅面向 Pi Roam。上游 [pi-cliproxyapi-provider v1.5.3](https://github.com/router-for-me/pi-cliproxyapi-provider/tree/1dcbd21) 是 Pi CLI 扩展，不能直接加载。此项目沿用其端点、目录映射和推理偏好规则，通过 Roam 的 `ModelProvider`、`ModelDefinitions` 和 `ModelProviderCode` 接口重新实现。聊天使用 Roam 的 Responses 适配器和普通 API Key，不依赖 ChatGPT OAuth 或 WebSocket，不读取 CLI 配置，也不提供终端命令或状态栏。

开发环境需要 Node.js ≥ 26.15.1：

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

集成测试在临时目录运行隔离的 Pi Roam 服务器和真实会话 Worker，使用本地模拟网关验证授权、刷新、重启、密钥更换和 SSE 回复，不需要真实密钥。

## 发布版本

在工作区干净的 `main` 分支运行 `npm version patch`（或 `minor` / `major`），命令会同步更新包版本、插件版本和锁文件，创建提交及 `vX.Y.Z` 标签。执行 `git push --atomic origin main --follow-tags` 一起推送提交和标签。

[发布工作流](https://github.com/ipfans/pi-roam-cliproxyapi-provider/actions/workflows/publish.yml) 会核对版本与标签、运行测试并检查打包后的插件。通过后，GitHub Actions 使用 OIDC 将同一个压缩包发布至 npm，并附带来源证明。正式版使用 `latest`，预发布版使用 `next`。手动运行工作流只构建，不发布。

## 许可证

Copyright (c) 2026 ipfans。本项目采用 [MIT + NO CLAUDE (MITNC-1.0)](./LICENSE) 许可证。

来自 `pi-cliproxyapi-provider` 的上游原始代码仍适用[原 MIT 许可证](./THIRD_PARTY_NOTICES.md)。
