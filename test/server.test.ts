import assert from "node:assert/strict";
import { once } from "node:events";
import { copyFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, sessionOf, until } from "@earendil-works/pi-roam/v1";
import { CredentialSignIn, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, owner, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { CLIProxyAPI } from "../contract.ts";

it("loads in a real isolated Roam server, signs in, publishes models and refreshes safely", async (t) => {
	let key = "demo-key";
	const original = [
		{ slug: "gpt-5", service_tiers: ["priority"] },
		{ slug: "judge", supports_decisions: true },
	];
	let catalog = original;
	let request: { model: string; service_tier: string; stream: boolean; input: { role: string }[] } | undefined;
	const proxy = createServer(async (req, res) => {
		if (
			req.url === "/prefix/backend-api/codex/responses" &&
			req.method === "POST" &&
			req.headers.authorization === `Bearer ${key}`
		) {
			let raw = "";
			for await (const chunk of req) raw += chunk;
			request = JSON.parse(raw);
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			const item = {
				type: "message",
				id: "msg_demo",
				role: "assistant",
				status: "completed",
				content: [{ type: "output_text", text: "Hello from CPA", annotations: [] }],
			};
			for (const event of [
				{
					type: "response.output_item.added",
					output_index: 0,
					item: { ...item, content: [], status: "in_progress" },
				},
				{ type: "response.output_text.delta", output_index: 0, content_index: 0, delta: "Hello from CPA" },
				{ type: "response.output_item.done", output_index: 0, item },
				{ type: "response.completed", response: { id: "resp_demo", status: "completed", output: [item] } },
			])
				res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
			return res.end();
		}
		if (req.url !== "/prefix/v1/models?client_version=pi") return res.writeHead(404).end();
		if (req.headers.authorization !== `Bearer ${key}`)
			return res.writeHead(401).end(`error: ${req.headers.authorization}`);
		res.setHeader("Content-Type", "application/json");
		res.end(JSON.stringify({ models: catalog }));
	});
	proxy.listen(0, "127.0.0.1");
	await once(proxy, "listening");
	t.after(() => proxy.close());
	const at = proxy.address();
	assert.ok(at && typeof at !== "string");
	const root = `http://127.0.0.1:${at.port}/prefix`;
	// Load the source without node_modules: nested built-ins overlap the test server's own plugins.
	const plugin = await mkdtemp(join(tmpdir(), "test-cliproxyapi-"));
	t.after(() => rm(plugin, { recursive: true, force: true }));
	for (const file of await readdir(".")) {
		if (/\.(tsx?|md)$/.test(file) || ["plugin.json", "package.json"].includes(file))
			await copyFile(file, join(plugin, file));
	}
	let server = await testServer({ plugins: [plugin] }, context);
	t.after(() => server.close(context));
	const maker = await owner(server, context);
	const workspace = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const attempt = await server.host.root(
		async (ctx) => {
			const login = await ctx.get(CredentialSignIn, {});
			const id = await login.start({ flow: flowOf(CLIProxyAPI), method: "api_key" }, ctx);
			const asking = await until(login.attempt, (a) => a?.status === "working" && !!a.prompt, within("prompt", ctx));
			assert.ok(asking?.status === "working" && asking.prompt?.type === "secret");
			await login.answer({ prompt: asking.prompt.prompt, value: key }, ctx);
			await until(login.attempt, (a) => a?.status === "done", within("sign-in", ctx));
			return id;
		},
		context,
		{ principal: maker },
	);
	const provider = await server.host.root(async (ctx) => {
		const vault = await ctx.get(OneThing, { kind: ids.kind("pi.secrets.file") });
		await until(vault.thing, Boolean, within("seed file vault", ctx));
		const result = await makeThing(
			await ctx.get(Things, {}),
			CLIProxyAPI,
			{
				workspace,
				name: "Local proxy",
				input: { attempt, address: `${root}/v1` },
				by: { kind: "person", person: maker.person },
			},
			ctx,
		);
		return result.thing;
	}, context);
	const checkModels = () =>
		server.host.root(async (ctx) => {
			const list = await ctx.get(SessionModels, { workspace, agents: "new" });
			await until(list.complete, Boolean, within("session models", ctx));
			const rows = await list.list!({}, ctx);
			assert.deepEqual(
				rows.find((r) => r.provider === provider)?.models.map((m) => m.model),
				["gpt-5"],
			);
			const definition = await list.definition!({ provider, model: ids.model("gpt-5") }, ctx);
			assert.ok(definition && typeof definition === "object" && "baseUrl" in definition);
			assert.equal(definition.baseUrl, `${root}/backend-api/codex`);
			assert.equal(JSON.stringify(definition).includes("demo-key"), false);
			const classifiers = await list.typed!({ type: "classifier" }, ctx);
			assert.equal(classifiers.find((r) => r.provider === provider)?.models[0]?.model, "judge");
		}, context);
	await checkModels();
	key = "different-key";
	server = await server.restart(context);
	await checkModels();
	await server.host.root(
		async (ctx) => {
			const held = await ctx.get(CLIProxyAPI.contract, { workspace, thing: provider });
			assert.equal(held.authorize, undefined);
			assert.equal(held.address?.value, root);
			assert.equal(held.tier?.value, "standard");
			await held.setTier!({ tier: "priority" }, ctx);
			await until(held.tier!, (v) => v === "priority", within("speed", ctx));
			await assert.rejects(
				held.refreshModels!({}, ctx),
				(error) => String(error).includes("401") && !String(error).includes("demo-key"),
			);
			const watch = await held.models.watch(ctx);
			assert.equal(watch.value.rows[0]?.model, "gpt-5");
			await watch.stop();
			key = "demo-key";
			catalog = [];
			await held.refreshModels!({}, ctx);
			await until(held.models, (v) => v.rows.length === 0, within("empty catalog", ctx));
			key = "different-key";
			catalog = original;
			// Replace the credential with a thing-bound attempt, retaining the selected tier.
			const login = await ctx.get(CredentialSignIn, {});
			const id = await held.startSignIn!({}, ctx);
			const asking = await until(
				login.attempt,
				(a) => a?.status === "working" && !!a.prompt,
				within("new prompt", ctx),
			);
			assert.ok(asking?.status === "working" && asking.prompt?.type === "secret");
			await login.answer({ prompt: asking.prompt.prompt, value: key }, ctx);
			await until(login.attempt, (a) => a?.status === "done", within("new key", ctx));
			await held.signInAgain!({ attempt: id }, ctx);
			await until(held.models, (v) => v.rows.length === 1, within("replaced key catalog", ctx));
		},
		context,
		{ principal: maker },
	);
	// Go through a real session worker: authorization, streaming transport and transcript delivery.
	await server.host.root(async (ctx) => {
		const model = { provider, model: ids.model("gpt-5"), thinking: "off" } as const;
		const made = await makeWorkspace(
			await ctx.get(Things, {}),
			SessionWorkspace,
			{
				workspace,
				name: "CPA smoke",
				input: { model, location: null },
				by: { kind: "person", person: maker.person },
			},
			ctx,
		);
		const control = await ctx.get(SessionControl, { session: sessionOf(made.workspace) });
		await control.send({ text: "Say hello.", author: maker, requestId: "first" }, ctx);
		for (let i = 0; i < 200; i++) {
			const result = await control.answer({ entries: 5 }, ctx);
			if (result.answers[0]?.text === "Hello from CPA") return;
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		assert.fail(`No reply. Request sent: ${!!request}. Worker errors: ${JSON.stringify(server.errors)}`);
	}, context);
	assert.equal(request?.model, "gpt-5");
	assert.equal(request?.service_tier, "priority");
	assert.equal(request?.stream, true);
	assert.equal(request?.input[0]?.role, "developer");
	assert.deepEqual(server.errors, []);
});
