import assert from "node:assert/strict";
import { it } from "node:test";
import { normalizeContext } from "@earendil-works/pi-roam/v1/worker";
import { parseCatalog, toModel } from "../catalog.ts";
import { TIER_ENV } from "../contract.ts";
import { codexPayload } from "../responses.ts";
import { requests } from "../worker.ts";

const root = "https://proxy.example/prefix";
const key = "demo-cpa-key";

it("pins initial effort and sends only changes before a new user turn or after tool outputs", () => {
	const update = (effort: string) => ({ type: "configuration_update", reasoning: { effort } });
	const user = { role: "user", content: "question" };
	const answer = { role: "assistant", content: "answer" };
	const tool = { type: "function_call_output", output: "ok" };
	const payload = {
		model: "gpt-local",
		reasoning: { effort: "medium", summary: "auto" },
		prompt_cache_key: "abc",
		input: [
			user,
			update("low"),
			answer,
			user,
			update("low"),
			answer,
			user,
			update("high"),
			answer,
			tool,
			update("low"),
		],
	};
	const adapted = codexPayload(payload, "ultrafast");
	assert.deepEqual(adapted, {
		...payload,
		reasoning: { effort: "low", summary: "auto" },
		text: { verbosity: "low" },
		include: ["reasoning.encrypted_content"],
		tool_choice: "auto",
		parallel_tool_calls: true,
		service_tier: "ultrafast",
		input: [
			{ role: "developer", content: "You are a helpful assistant." },
			user,
			answer,
			user,
			answer,
			update("high"),
			user,
			answer,
			tool,
			update("low"),
		],
	});
	assert.equal(payload.input.length, 11);
});

it("passes ordinary API keys to Responses and redacts echoed keys, without accelerating unsupported models", async () => {
	const provider = await requests();
	const model = toModel(root, parseCatalog([{ id: "gpt-local", additional_speed_tiers: ["fast"] }])[0]);
	assert.ok(model.type !== "classifier");
	let sent: { url: string; key: string | null; body: Record<string, unknown> } | undefined;
	const stream = provider.streamSimple(
		model,
		normalizeContext({ systemPrompt: "Keep this", messages: [{ role: "user", content: "Hello", timestamp: 1 }] }),
		{
			apiKey: key,
			env: { [TIER_ENV]: "ultrafast" },
			maxRetries: 0,
			sessionId: "session",
			fetch: async (url, init) => {
				sent = {
					url: String(url),
					key: new Headers(init?.headers).get("Authorization"),
					body: JSON.parse(String(init?.body)),
				};
				return Response.json({ error: { message: `unauthorized ${key}` } }, { status: 401 });
			},
		},
	);
	const result = await stream.result();
	assert.equal(result.stopReason, "error");
	assert.equal(result.errorMessage?.includes(key), false);
	assert.equal(sent?.url, `${root}/backend-api/codex/responses`);
	assert.equal(sent?.key, `Bearer ${key}`);
	assert.equal(sent?.body.service_tier, undefined);
	assert.equal(sent?.body.prompt_cache_key, "session");
	assert.match(JSON.stringify(sent?.body.input), /Keep this/);
});

it("dispatches hidden Decisions models through Roam's classifier adapter at /v1/decisions", async () => {
	const provider = await requests();
	const model = toModel(root, parseCatalog([{ slug: "decide", supports_decisions: true, visibility: "hide" }])[0]);
	assert.equal(model.type, "classifier");
	const answer = await provider.classify!(
		model,
		{
			state: {},
			questions: { choose: { type: "bool", instructions: "Ok?", criteria: { true: "yes", false: "no" } } },
		},
		{
			apiKey: key,
			fetch: async (url, init) => {
				assert.equal(String(url), `${root}/v1/decisions`);
				assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${key}`);
				return Response.json({ answers: [{ name: "choose", type: "predicate", probability: 0.8 }] });
			},
		},
	);
	assert.equal(answer.stopReason, "stop", answer.errorMessage);
	assert.deepEqual(answer.answers.choose, { type: "bool", probability: 0.8 });
});

it("converts streamed tool calls and carries the selected reasoning effort and service tier", async () => {
	const provider = await requests();
	const model = toModel(
		root,
		parseCatalog([
			{
				slug: "gpt-local",
				supported_reasoning_levels: ["low", "high"],
				supports_reasoning_effort_updates: true,
				service_tiers: ["priority"],
			},
		])[0],
	);
	assert.ok(model.type !== "classifier");
	const context = normalizeContext({
		systemPrompt: "Be helpful.",
		tools: [{ name: "lookup", description: "Find a value", parameters: { type: "object", properties: {} } }],
		messages: [{ role: "user", content: "Find this", timestamp: 1 }],
	});
	const item = {
		type: "function_call",
		id: "fc_1",
		call_id: "call_1",
		name: "lookup",
		arguments: "{}",
		status: "completed",
	};
	const events = [
		{ type: "response.output_item.added", output_index: 0, item: { ...item, arguments: "", status: "in_progress" } },
		{ type: "response.function_call_arguments.delta", output_index: 0, delta: "{}" },
		{ type: "response.output_item.done", output_index: 0, item },
		{ type: "response.completed", response: { status: "completed", output: [item] } },
	];
	const reply = await provider
		.streamSimple(model, context, {
			apiKey: key,
			env: { [TIER_ENV]: "ultrafast" },
			reasoning: "high",
			maxRetries: 0,
			fetch: async (_url, init) => {
				const body = JSON.parse(String(init?.body));
				assert.equal(body.tools[0].name, "lookup");
				assert.equal(body.service_tier, "ultrafast");
				assert.equal(body.reasoning.effort, "high");
				assert.equal(body.input.length, 2);
				return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
					headers: { "content-type": "text/event-stream" },
				});
			},
		})
		.result();
	assert.equal(reply.stopReason, "toolUse", reply.errorMessage);
	const call = reply.content[0];
	assert.ok(call?.type === "toolCall");
	assert.equal(call.name, "lookup");
	assert.deepEqual(call.arguments, {});
});
