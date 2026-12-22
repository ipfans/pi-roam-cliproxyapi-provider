import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import {
	type AssistantMessageEvent,
	lazyStream,
	loadProvider,
	openAIResponsesApi,
	type ProviderStreams,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { CLIProxyAPI, PROVIDER, TIER_ENV } from "./contract.ts";
import { codexPayload } from "./responses.ts";

function clean(message: string, key: string | undefined) {
	if (!key) return message;
	if (key.length < 4) return "CLIProxyAPI request failed.";
	return message.replaceAll(key, "[redacted]");
}

// A third-party provider, unlike a built-in one, is responsible for its own error redaction.
async function* redact(events: AsyncIterable<AssistantMessageEvent>, key?: string) {
	for await (const event of events) {
		if (event.type === "error" && event.error.errorMessage) {
			const message = clean(event.error.errorMessage, key);
			const errorMessage = /closed network connection/i.test(message) ? `Network error: ${message}` : message;
			yield { ...event, error: { ...event.error, errorMessage } };
		} else yield event;
	}
}

/** The Codex OAuth client requires a ChatGPT token. CPA takes a plain Bearer key, so use the
 * host's public Responses SSE adapter on the Codex route, not a patched/private pi-ai import. */
export async function requests(): Promise<Provider> {
	const api = openAIResponsesApi();
	const run =
		(method: "stream" | "streamSimple"): ProviderStreams["stream"] =>
		(model, context, options) => {
			const tier = "cpaFast" in model && model.cpaFast ? options?.env?.[TIER_ENV] : undefined;
			const send = options?.fetch ?? globalThis.fetch;
			return lazyStream(
				model,
				async () => {
					const events = api[method](model, context, {
						...options,
						headers: { "OpenAI-Beta": "responses=experimental", ...options?.headers },
						fetch: (url, init) => send(url, { ...init, redirect: "error" }),
						onPayload: async (payload, target) => {
							const next = await options?.onPayload?.(payload, target);
							return codexPayload(next === undefined ? payload : next, tier);
						},
					});
					return redact(events, options?.apiKey);
				},
				undefined,
				options?.signal,
			);
		};
	return {
		id: PROVIDER,
		name: "CLIProxyAPI",
		chatApis: ["openai-responses"],
		auth: { apiKey: { name: "API key", resolve: async () => undefined } },
		getModels: () => [], // Pi Roam supplies the models and the request's auth from the held thing.
		stream: run("stream"),
		streamSimple: run("streamSimple"),
		classify: async (model, context, options) => {
			const classify = (await loadProvider("openai"))?.classify;
			if (!classify) throw new Error("Missing OpenAI Decisions adapter");
			const send = options?.fetch ?? globalThis.fetch;
			const result = await classify(model, context, {
				...options,
				fetch: (url, init) => send(url, { ...init, redirect: "error" }),
			});
			return result.errorMessage ? { ...result, errorMessage: clean(result.errorMessage, options?.apiKey) } : result;
		},
	};
}

export default defineFacet((_host, self) => {
	thingHarness(self, CLIProxyAPI);
	self.contribute(ModelProviderCode, [{ kind: CLIProxyAPI.name, load: requests }]);
});
