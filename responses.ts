// pi-ai's Responses adapter writes the effort of each recorded assistant just before its response,
// plus the current effort at the end. CLIProxyAPI expects a stable initial effort and changes at
// prompt boundaries. Adapted from pi-cliproxyapi-provider's reshapeConfigurationUpdates (MIT).
type Item = { type?: string; role?: string; content?: unknown; reasoning?: { effort?: string } };

function placeEffortUpdates(body: Record<string, unknown>, items: Item[]): Item[] {
	let initial: string | undefined;
	let current: string | undefined;
	let userStart: number | undefined;
	const input: Item[] = [];
	for (const item of items) {
		if (item.type !== "configuration_update" || !item.reasoning?.effort) {
			// Preserve groups of consecutive user messages. Tool continuations keep their change
			// after the tool outputs, never between a call and its result.
			if (item.role === "user") userStart ??= input.length;
			else if (item.role === "assistant" || item.type?.endsWith("_output")) userStart = undefined;
			input.push(item);
			continue;
		}
		const effort = item.reasoning.effort;
		if (current !== undefined && current !== effort) input.splice(userStart ?? input.length, 0, item);
		initial ??= effort;
		current = effort;
		userStart = undefined;
	}
	if (initial) body.reasoning = { ...(body.reasoning as object), effort: initial };
	return input;
}

/** Adapt only the outgoing wire body. The caller's transcript and prompt cache key stay intact. */
export function codexPayload(payload: unknown, tier?: string): unknown {
	if (!payload || typeof payload !== "object" || !("input" in payload) || !Array.isArray(payload.input))
		return payload;
	const body: Record<string, unknown> = {
		text: { verbosity: "low" },
		include: ["reasoning.encrypted_content"],
		tool_choice: "auto",
		parallel_tool_calls: true,
		...payload,
	};
	if (tier === "priority" || tier === "ultrafast") body.service_tier = tier;
	const input = placeEffortUpdates(body, payload.input);
	if (typeof body.model === "string" && /^gpt-/i.test(body.model)) {
		const first = input[0];
		if (first?.role === "system" || first?.role === "developer") {
			input[0] = { ...first, role: "developer" };
		} else {
			const prompt =
				typeof body.instructions === "string" && body.instructions.trim()
					? body.instructions
					: "You are a helpful assistant.";
			input.unshift({ role: "developer", content: prompt });
		}
		delete body.instructions;
	}
	return { ...body, input };
}
