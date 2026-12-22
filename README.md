# pi-roam-cliproxyapi-provider

**English** | [简体中文](./README.zh-Hans.md)

A native [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) model provider for **Pi Roam**. Connect your gateway to see its models in the session model picker without editing `models.json`. The plugin supports streaming responses, tool calls, image input, reasoning effort, and service tiers.

## Installation

You need Pi Roam 1.10 or 1.11 and a running CLIProxyAPI server reachable from the Pi Roam host. The plugin does not start the gateway for you.

1. As the Pi owner, open **Settings → This Pi → Plugins → Add plugin**.
2. Enter `npm:pi-roam-cliproxyapi-provider` as the source. Install and enable **pi-roam-cliproxyapi-provider**.
3. In the workspace where you want to use the models, open **Settings → + New → Model provider → CLIProxyAPI**. Create the provider in **Global** to make it available to child workspaces.
4. Enter the server address, click **Sign in**, enter your CLIProxyAPI API key, then click **Continue → Make**. The plugin verifies the key and fetches the model list when it creates the provider.
5. Select the provider and a model in the session model picker. You can refresh the list, replace the API key, or change the service tier in the provider settings.

If you have the `pi-roam` command installed, you can replace steps 1 and 2 with:

```sh
pi-roam plugin install npm:pi-roam-cliproxyapi-provider
```

To follow the GitHub default branch instead of npm releases, use `git:github.com/ipfans/pi-roam-cliproxyapi-provider` as the source. For local development, run `pi-roam plugin install "$PWD"` from the project root instead. Pi Roam loads the plugin from source. No build step is required. After editing the source, click **Apply** on the Plugins page.

## Server address and endpoints

The default address is `http://127.0.0.1:8317`. You can also enter a bare host and port (`127.0.0.1:8317`), an address ending in `/v1` or `/backend-api`, or a reverse proxy URL with a path prefix. For example, `https://gateway.example/cpa/v1` resolves to the base URL `https://gateway.example/cpa`.

| Purpose | Endpoint relative to the base URL |
| --- | --- |
| Model discovery and refresh | `GET /v1/models?client_version=pi` |
| Chat, image input, and tool calls | `POST /backend-api/codex/responses` (SSE) |
| Classifiers with `supports_decisions` | `POST /v1/decisions` |

Requests use `Authorization: Bearer …`. Only connect to trusted gateways. Use HTTPS for remote servers. The plugin rejects addresses with embedded credentials, query strings, or fragments and does not follow redirects.

Pi Roam manages API keys through Auth and Secrets. The model cache stores only model metadata. Each provider has its own address, credentials, and service tier. To change the address, create a new provider. This prevents the plugin from sending an existing key to a different server.

## Behavior and troubleshooting

- **Model discovery:** The plugin accepts a `models` array, a `data` array, or a top-level array. It removes duplicates by `slug` or `id`, skips hidden chat models, and reserves Decisions models for classification tools. The catalog determines reasoning levels, image support, context and output limits, and grammar tool support.
- **Refresh:** The plugin loads the saved catalog on startup and refreshes it every four hours while the provider is active. If a background refresh fails, it retries after ten minutes. A failed request preserves the previous list. A valid empty list clears it. Click **Refresh models** in the provider settings to refresh manually.
- **Service tiers and cost:** The default is **Standard**. **Fast** and **Ultra Fast** send `priority` and `ultrafast`, respectively, only for models with a nonempty `service_tiers` list. These tiers may cost more. Price estimates use exact model ID matches from Pi Roam’s built-in OpenAI, Anthropic, and Google catalogs. Unmatched models show zero cost, which does not mean they are free.
- **401 or 403:** Check the server address and click **Replace API key** to authenticate again. If provider creation failed, sign in again before retrying.
- **Models appear but chat returns 404:** Check that your reverse proxy forwards `/backend-api/codex/responses`. A gateway that only exposes `/v1/chat/completions` is not sufficient.

## Implementation and testing

This plugin targets Pi Roam only. The upstream [pi-cliproxyapi-provider v1.5.3](https://github.com/router-for-me/pi-cliproxyapi-provider/tree/1dcbd21) is a Pi CLI extension and cannot be loaded directly in Pi Roam. This project adapts its endpoints, model mappings, and reasoning preferences using Roam’s `ModelProvider`, `ModelDefinitions`, and `ModelProviderCode` APIs. Chat uses Roam’s Responses adapter with a regular API key. It requires neither ChatGPT OAuth nor WebSockets. The plugin does not read Pi CLI configuration or add terminal commands or a status bar.

Development requires Node.js 26.15.1 or later:

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
```

The integration test runs an isolated Pi Roam server and a real session worker in a temporary directory. A local mock gateway exercises authentication, catalog refresh, server restarts, key replacement, and SSE replies. No live API key is required.

## Releasing

From a clean `main` checkout, run `npm version patch` (or `minor` / `major`) to update both manifests and the lockfile, commit the change, and create a `vX.Y.Z` tag. Run `git push --atomic origin main --follow-tags` to push the commit and tag together.

The [publish workflow](https://github.com/ipfans/pi-roam-cliproxyapi-provider/actions/workflows/publish.yml) checks the tag against the manifests, runs the tests, and validates the packed plugin. It publishes the checked tarball to npm via GitHub OIDC with provenance. Stable releases use `latest`; prereleases use `next`. A manual workflow run only builds the tarball.

## License

Copyright (c) 2026 ipfans. Licensed under [MIT + NO CLAUDE (MITNC-1.0)](./LICENSE).

The original portions of `pi-cliproxyapi-provider` remain under their [upstream MIT license](./THIRD_PARTY_NOTICES.md).
