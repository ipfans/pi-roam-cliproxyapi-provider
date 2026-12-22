import assert from "node:assert/strict";
import { it } from "node:test";
import { serverRoot } from "../address.ts";
import { parseCatalog, toModel } from "../catalog.ts";

it("normalizes a bare host, API suffixes and reverse-proxy prefixes", () => {
	assert.equal(serverRoot("127.0.0.1:8317"), "http://127.0.0.1:8317");
	for (const suffix of ["", "/", "/v1", "/backend-api//"]) {
		assert.equal(serverRoot(` https://cpa.example/custom${suffix} `), "https://cpa.example/custom");
	}
	for (const address of ["", "ftp://cpa", "http://me:key@host", "https://host?key=a", "bad host", "https://host/#x"]) {
		assert.equal(serverRoot(address), undefined);
	}
});

it("accepts both CPA and OpenAI model lists but does not confuse malformed responses with empty lists", () => {
	assert.deepEqual(parseCatalog({ models: [] }), []);
	assert.deepEqual(
		parseCatalog({ data: [{ id: "a" }, { slug: "a" }, { id: "b", visibility: "hide" }] }).map((m) => m.id),
		["a"],
	);
	assert.deepEqual(
		parseCatalog([{ slug: "foo", visibility: "hide", supports_decisions: true }]).map((m) => m.classifier),
		[true],
	);
	for (const invalid of [null, {}, { error: "invalid key" }, [null, {}]]) assert.throws(() => parseCatalog(invalid));
});

it("maps CPA capabilities without accepting server-supplied request headers or destinations", () => {
	const [entry] = parseCatalog({
		models: [
			{
				slug: " gpt-local ",
				id: "other",
				display_name: "My model",
				max_context_window: 256000,
				max_tokens: -10,
				max_output_tokens: 32768,
				input_modalities: ["image"],
				supported_reasoning_levels: ["none", { effort: "HIGH" }, "low"],
				apply_patch_tool_type: "freeform",
				supports_reasoning_effort_updates: true,
				service_tiers: ["priority"],
				baseUrl: "https://untrusted.example",
				headers: { Authorization: "unsafe" },
			},
		],
	});
	const model = toModel("http://localhost:8317", entry);
	assert.ok(model.type !== "classifier");
	assert.equal(model.id, "gpt-local");
	assert.equal(model.name, "My model");
	assert.equal(model.baseUrl, "http://localhost:8317/backend-api/codex");
	assert.equal(model.headers, undefined);
	assert.equal(model.maxTokens, 32768);
	assert.equal(model.contextWindow, 256000);
	assert.deepEqual(model.input, ["text", "image"]);
	assert.equal(model.thinkingLevelMap?.off, "none");
	assert.equal(model.thinkingLevelMap?.high, "high");
	assert.equal(model.thinkingLevelMap?.medium, null);
	assert.equal(model.compat?.supportsOpenAIGrammarTools, true);
	assert.equal(model.compat?.supportsMidConvoEffort, true);
	assert.equal(model.cpaFast, true);
});
