import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, type InputOf } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { componentOf, type MakeState } from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { waitFor } from "@testing-library/dom";
import { DEFAULT_ADDRESS } from "../address.ts";
import type { CLIProxyAPI } from "../contract.ts";
import { cliproxyapiPlugin } from "../plugin.ts";
import web, { Make } from "../web.tsx";

it("requires a fresh sign-in after the address changes and never submits a key", async (t) => {
	const workspace = ids.workspace("pi");
	const page = await pageStandIns(
		{
			tree: { workspace, kind: ids.kind("pi.things.pi"), name: "Pi" },
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: cliproxyapiPlugin.name, facet: web }],
			components: [
				componentOf(SignInForm, ({ onDone }) => (
					<button type="button" onClick={() => onDone("attempt" as AttemptId)}>
						Authenticate
					</button>
				)),
			],
		},
		context,
	);
	t.after(() => page.close(context));
	let state: MakeState<InputOf<typeof CLIProxyAPI>> | undefined;
	page.render(
		<Make
			workspace={workspace}
			blocked={false}
			onState={(s) => {
				state = s;
			}}
		/>,
	);
	const address = await page.screen.findByRole("textbox");
	await waitFor(() => assert.equal(state?.kind, "missing"));
	await page.user.click(page.screen.getByText("Authenticate"));
	await waitFor(() =>
		assert.deepEqual(state, {
			kind: "ready",
			name: "CLIProxyAPI",
			input: { address: DEFAULT_ADDRESS, attempt: "attempt" },
		}),
	);
	await page.user.clear(address);
	await page.user.type(address, "https://proxy.example/v1");
	await waitFor(() => assert.equal(state?.kind, "missing"));
	assert.deepEqual(page.errors, []);
});
