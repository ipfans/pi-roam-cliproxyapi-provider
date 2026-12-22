import {
	arr,
	type Ctx,
	defineFacet,
	EpochMs,
	epochNow,
	epochOf,
	type IdOf,
	invalid,
	type JsonValue,
	method,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	DEFAULT_PROMPT_CACHE,
	ModelId,
	type ModelProviderInfo,
	type ModelsRefreshedAt,
	PromptCache,
	TypedModelInfo,
} from "@earendil-works/pi-roam/v1/providers";
import { policyRefusal, runBlock, sameRuns, ThingBlocks, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import {
	CheckSchedule,
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
	typedModelInfo,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { serverRoot } from "./address.ts";
import { discover, Entry, toModel } from "./catalog.ts";
import { AccountId, CLIProxyAPI, PROVIDER, TIER_ENV, Tier } from "./contract.ts";
import { messages } from "./messages.ts";
import { cliproxyapiPlugin } from "./plugin.ts";

const flow = flowOf(CLIProxyAPI);
type Account = IdOf<typeof CLIProxyAPI>;
type Context = Ctx<PiRoamPrincipal>;
const REFRESH_MS = 4 * 60 * 60 * 1000;

// Address is immutable. A new address requires a new provider and an explicit sign-in.
const Connection = cliproxyapiPlugin.thingValue(CLIProxyAPI, "connection", {
	version: 1,
	schema: obj({ root: str(), token: str(), entries: arr(Entry), checkedAt: EpochMs }),
	empty: { root: "", token: "", entries: [], checkedAt: epochOf(0) },
});
const Speed = cliproxyapiPlugin.thingValue(CLIProxyAPI, "speed", { version: 1, schema: Tier, empty: "standard" });
const Cache = cliproxyapiPlugin.thingValue(CLIProxyAPI, "cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

// One live catalog per provider (not per viewer or session), also used by ModelDefinitions.
const Catalog = cliproxyapiPlugin.local("catalog", {
	version: 1,
	params: { thing: AccountId },
	members: {
		root: str(),
		rows: ModelRows,
		typed: arr(TypedModelInfo),
		definition: method(obj({ model: ModelId }), unknown()),
		refresh: method(obj({})),
	},
});

// Only this immutable root is trusted, never a destination from model metadata.
function runsOf({ root }: { root: string }) {
	return { kind: "url", url: `${root}/` } as const;
}

async function recover(thing: Account, ctx: Context) {
	const things = await ctx.get(Things, {});
	const row = await things.judgedRow({ thing }, ctx);
	if (!row) return;
	const root = (await ctx.get(Catalog, { thing })).root.value;
	const runs = runsOf({ root });
	if (root && row.runs && sameRuns(row.runs, runs)) return;
	const { token } = await things.markRuns({ thing }, ctx);
	await things.settleRuns(
		{
			thing,
			token,
			current: root ? { kind: "known", runs } : { kind: "unknown", why: "Missing CLIProxyAPI address" },
		},
		ctx,
	);
}

function personOf(by: { kind: string; person?: PersonId }): PersonId {
	if (by.kind !== "person" || !by.person) throw invalid("args", "cliproxyapi: only a person can sign in");
	return by.person;
}

function apiKey(value: unknown): string {
	if (typeof value !== "string" || !/^[!-~]+$/.test(value.trim())) {
		throw invalid("args", "cliproxyapi: invalid API key", { message: messages.message("invalidKey") });
	}
	return value.trim();
}

/** Check the key against this address before saving it. The resulting metadata contains no credential. */
async function signIn(
	thing: Account,
	person: PersonId,
	attempt: AttemptId,
	root: string,
	binding: "unbound" | "thing",
	ctx: Context,
) {
	const { token, metadata } = await saveSignInCredential(
		{ thing, person, attempt, flow, binding },
		async (value) => {
			const key = apiKey(value);
			const entries = await discover(root, key, ctx.abortSignal);
			return { value: key, metadata: { root, entries, checkedAt: epochNow() } };
		},
		ctx,
	);
	return { ...metadata, token };
}

async function readKey(thing: Account, token: string, ctx: Context): Promise<string> {
	return withSecret(
		await ctx.get(Secrets, {}),
		{ thing, token },
		(bytes) => apiKey(JSON.parse(new TextDecoder().decode(bytes))),
		ctx,
	);
}

export default defineFacet((host, self) => {
	self.contribute(CredentialFlows, [
		{
			flow,
			methods: [{ method: "api_key", label: messages.message("key") }],
			run: async (interaction) => interaction.prompt({ type: "secret", message: "API key" }),
		},
	]);

	host.serve(Catalog, ({ thing }, object) => {
		const connection = Connection.at(object, thing);
		const summaries = object.derive([connection.value], ([{ root, entries }]) => {
			const chat = [],
				typed = [];
			for (const entry of entries) {
				const model = toModel(root, entry);
				if (model.type === "classifier") typed.push(typedModelInfo(model));
				else chat.push(modelInfo(model));
			}
			return { chat, typed };
		});
		const blocks = object.get(ThingBlocks, { thing, kind: CLIProxyAPI.name });
		const schedule = new CheckSchedule();
		const refresh = async (ctx: Context) => {
			const { root, token, checkedAt } = connection.value.value;
			const key = await readKey(thing, token, ctx);
			const denied = runBlock(blocks.judged.value, runsOf({ root }));
			if (denied) throw policyRefusal(CLIProxyAPI.name, denied);
			const entries = await discover(root, key, ctx.abortSignal);
			await connection.update((current) => {
				// A replacement or another successful refresh supersedes an outstanding fetch.
				if (current.token !== token || current.checkedAt !== checkedAt) return current;
				return { root, token, entries, checkedAt: epochNow() };
			}, ctx);
			schedule.dueIn(REFRESH_MS);
			return null;
		};
		object.onLive(async (ctx) => {
			schedule.dueAt(connection.value.value.checkedAt + REFRESH_MS);
			await schedule.run(async () => {
				try {
					await refresh(ctx);
				} catch {
					// Keep the last working catalog. Manual refresh surfaces the error immediately.
					schedule.dueIn(10 * 60 * 1000);
				}
			}, ctx);
		});
		return {
			root: object.derive([connection.value], ([{ root }]) => root),
			rows: modelRows(
				object,
				object.derive([summaries], ([{ chat }]) => chat),
			),
			typed: object.derive([summaries], ([{ typed }]) => typed),
			definition: async ({ model }) => {
				const { root, entries } = connection.value.value;
				const found = entries.find(({ id }) => id === model);
				return found ? modelDefinition(toModel(root, found)) : null;
			},
			refresh: (_args, ctx) => refresh(ctx),
		};
	});
	self.contribute(ModelDefinitions, [
		{
			kind: CLIProxyAPI.name,
			definition: async (provider, model, ctx) => {
				const catalog = await ctx.get(Catalog, { thing: provider as Account });
				return ((await catalog.definition({ model }, ctx)) ?? undefined) as JsonValue | undefined;
			},
			typed: async (provider, ctx) => (await ctx.get(Catalog, { thing: provider as Account })).typed.value,
		},
	]);

	thingServer(host, CLIProxyAPI, {
		policy: {
			restrict: {
				runs: {
					prepared: obj({ root: str() }),
					prepare: async ({ address }) => {
						const root = serverRoot(address);
						if (!root)
							throw invalid("args", "cliproxyapi: invalid address", {
								message: messages.message("invalidAddress"),
							});
						return { root };
					},
					runsOf,
					recover,
				},
			},
		},
		values: [Connection, Speed, Cache],
		making: async ({ thing, by, input, prepared }, ctx) => {
			await Connection.start(
				thing,
				await signIn(thing, personOf(by), input.attempt, prepared!.root, "unbound", ctx),
				ctx,
			);
		},
		implement: ({ thing, self: object, caller }) => {
			const connection = Connection.at(object, thing);
			const catalog = object.get(Catalog, { thing });
			const speed = Speed.at(object, thing);
			const cache = Cache.at(object, thing);
			return {
				info: object.derive(
					[connection.value],
					([{ token }]): ModelProviderInfo => ({
						providerType: PROVIDER,
						providerName: "CLIProxyAPI",
						method: "api_key",
						status: token ? "signedIn" : "signInAgain",
						catalog: { kind: "listed" },
					}),
				),
				models: object.list("models", catalog.rows).value,
				modelsRefreshedAt: object.derive(
					[connection.value],
					([{ checkedAt }]): ModelsRefreshedAt => ({ kind: "refreshed", at: checkedAt }),
				),
				refreshModels: (_args, ctx) => catalog.refresh({}, ctx),
				promptCache: cache.value,
				setPromptCache: (change, ctx) => setPromptCache(cache, change, ctx),
				address: () => object.derive([connection.value], ([{ root }]) => root),
				tier: () => speed.value,
				setTier: ({ tier }, ctx) => speed.update(() => tier, ctx),
				authorize: async (_args, ctx) => ({
					auth: { apiKey: await readKey(thing, connection.value.value.token, ctx) },
					env: { [TIER_ENV]: speed.value.value },
				}),
				startSignIn: async (_args, ctx) => {
					const signIns = await ctx.get(CredentialSignIns, { person: personOf(caller) });
					return signIns.start({ flow, method: "api_key", thing }, ctx);
				},
				signInAgain: async ({ attempt }, ctx) => {
					const next = await signIn(thing, personOf(caller), attempt, connection.value.value.root, "thing", ctx);
					let previous = "";
					await connection.update((current) => {
						previous = current.token;
						return next;
					}, ctx);
					if (previous) await (await ctx.get(Secrets, {})).remove({ thing, token: previous }, ctx);
					return null;
				},
			};
		},
	});
});
