// CLIProxyAPI catalog rules adapted from router-for-me/pi-cliproxyapi-provider v1.5.3 (MIT).
import { arr, bool, int, invalid, type Model, num, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { loadProvider, type ModelTypeMap } from "@earendil-works/pi-roam/v1/server";
import { PROVIDER } from "./contract.ts";
import { messages } from "./messages.ts";

const rates = { input: num(), output: num(), cacheRead: num(), cacheWrite: num() };
const Cost = obj({ ...rates, imageOutput: opt(num()), tiers: opt(arr(obj({ ...rates, inputTokensAbove: num() }))) });
const FREE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

// Retain only the fields needed to rebuild models. No headers, endpoint overrides or raw response bodies.
export const Entry = obj({
	id: str(),
	name: str(),
	image: bool(),
	classifier: bool(),
	fast: bool(),
	grammar: bool(),
	midEffort: bool(),
	contextWindow: int(),
	maxTokens: int(),
	efforts: arr(str()),
	cost: Cost,
});
type Entry = Static<typeof Entry>;
const levels = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;

function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}
function limit(fallback: number, ...values: unknown[]): number {
	return values.find((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0) ?? fallback;
}
function invalidList() {
	return invalid("args", "cliproxyapi: invalid model catalog", { message: messages.message("badCatalog") });
}

export function parseCatalog(payload: unknown): Entry[] {
	const rows = record(payload) ? (Array.isArray(payload.models) ? payload.models : payload.data) : payload;
	if (!Array.isArray(rows)) throw invalidList();
	const entries = new Map<string, Entry>();
	let recognized = false;
	for (const row of rows) {
		if (!record(row)) continue;
		const id = text(row.slug) || text(row.id);
		if (!id || entries.has(id)) continue;
		recognized = true;
		const classifier = row.supports_decisions === true;
		if (!classifier && text(row.visibility).toLowerCase() === "hide") continue;
		const efforts = new Set<string>();
		if (Array.isArray(row.supported_reasoning_levels)) {
			for (const value of row.supported_reasoning_levels) {
				const level = text(record(value) ? value.effort : value).toLowerCase();
				if (level) efforts.add(level);
			}
		}
		entries.set(id, {
			id,
			name: text(row.display_name) || text(row.name) || id,
			image:
				Array.isArray(row.input_modalities) && row.input_modalities.some((v) => text(v).toLowerCase() === "image"),
			classifier,
			fast: Array.isArray(row.service_tiers) && row.service_tiers.length > 0,
			grammar: text(row.apply_patch_tool_type).toLowerCase() === "freeform",
			midEffort: row.supports_reasoning_effort_updates === true,
			contextWindow: limit(128_000, row.context_window, row.max_context_window),
			maxTokens: limit(16_384, row.max_tokens, row.max_output_tokens, row.max_completion_tokens),
			efforts: [...efforts],
			cost: FREE,
		});
	}
	if (rows.length && !recognized) throw invalidList();
	return [...entries.values()];
}

/** Use only exact matches in the host's bundled price lists, without contacting another service. */
async function addPrices(entries: Entry[]): Promise<void> {
	for (const [prefix, provider] of [
		["gpt-", "openai"],
		["claude-", "anthropic"],
		["gemini-", "google"],
	] as const) {
		const matches = entries.filter(({ id }) => id.startsWith(prefix));
		if (!matches.length) continue;
		const source = await loadProvider(provider);
		const prices = new Map(source?.getModels().map(({ id, cost }) => [id, cost]));
		for (const entry of matches) entry.cost = prices.get(entry.id) ?? FREE;
	}
}

export async function discover(root: string, key: string, signal?: AbortSignal): Promise<Entry[]> {
	const timeout = AbortSignal.timeout(60_000);
	let response: Response;
	try {
		response = await fetch(`${root}/v1/models?client_version=pi`, {
			headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
			redirect: "error",
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
		});
	} catch {
		signal?.throwIfAborted();
		throw invalid("args", "cliproxyapi: discovery failed", { message: messages.message("offline") });
	}
	if (response.status !== 200) {
		await response.body?.cancel();
		const { status } = response;
		throw invalid("args", `cliproxyapi: HTTP ${status}`, {
			message:
				status === 401 || status === 403 ? messages.message("unauthorized") : messages.message("http", status),
		});
	}
	const entries = parseCatalog(await response.json().catch(() => null));
	await addPrices(entries);
	return entries;
}

export type Chat = Model<"openai-responses"> & { cpaFast: boolean };

export function toModel(root: string, entry: Entry): Chat | ModelTypeMap["classifier"] {
	const { id, name, contextWindow, maxTokens, efforts, cost } = entry;
	const input: ("text" | "image")[] = entry.image ? ["text", "image"] : ["text"];
	const common = { id, name, provider: PROVIDER, contextWindow, input, cost };
	if (entry.classifier) return { ...common, type: "classifier", api: "openai-decisions", baseUrl: `${root}/v1` };
	const reasoning = levels.some((level) => efforts.includes(level));
	const thinkingLevelMap: Chat["thinkingLevelMap"] = { off: efforts.includes("none") ? "none" : null };
	for (const level of levels) thinkingLevelMap[level] = efforts.includes(level) ? level : null;
	return {
		...common,
		api: "openai-responses",
		baseUrl: `${root}/backend-api/codex`,
		maxTokens,
		reasoning,
		...(reasoning ? { thinkingLevelMap } : {}),
		cpaFast: entry.fast,
		compat: {
			supportsOpenAIGrammarTools: entry.grammar,
			supportsMidConvoEffort: reasoning && entry.midEffort,
			supportsLongCacheRetention: false,
		},
	};
}
