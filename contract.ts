import { editor, type IdOf, method, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ModelProvider, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { cliproxyapiPlugin } from "./plugin.ts";

export const PROVIDER = "cliproxyapi" as ProviderTypeId;
export const TIER_ENV = "CLIPROXYAPI_SERVICE_TIER";
export const Tier = oneOf("standard", "priority", "ultrafast");
export type Tier = Static<typeof Tier>;

export const CLIProxyAPI = cliproxyapiPlugin.thing("provider", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	input: obj({ address: str({ min: 1, max: 2000 }), attempt: AttemptId }),
	state: { address: str(), tier: Tier },
	methods: { setTier: method(obj({ tier: Tier })), startSignIn: method(obj({}), AttemptId) },
	ticks: {
		configure: {
			label: messages.message("configure"),
			for: "people",
			gives: ["address", "tier", "setTier", "startSignIn"],
		},
	},
});

export const AccountId = str<IdOf<typeof CLIProxyAPI>>();
