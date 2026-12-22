import { Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, type InputOf, Translations } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ErrorLine,
	InputRow,
	type MakeProps,
	NeurologyIcon,
	PickRow,
	RowList,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { ModelsRefreshedRow, ModelsRow, PromptCacheSettings } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { DEFAULT_ADDRESS, serverRoot } from "./address.ts";
import { CLIProxyAPI, type Tier } from "./contract.ts";
import { messages } from "./messages.ts";

const flow = flowOf(CLIProxyAPI);
const read = ["info", "models", "modelsRefreshedAt", "promptCache"] as const;

export function Make({ onState, prefill, blocked }: MakeProps<InputOf<typeof CLIProxyAPI>>) {
	const { t } = useMessages(messages);
	const [address, setAddress] = useState(prefill?.address ?? DEFAULT_ADDRESS);
	const [attempt, setAttempt] = useState<AttemptId>();
	const root = serverRoot(address);
	useMakeState(onState, () => {
		if (!root) return { kind: "missing", line: t("invalidAddress") };
		if (!attempt) return { kind: "missing", line: t("finish") };
		return { kind: "ready", name: "CLIProxyAPI", input: { address, attempt } };
	}, [address, root, attempt, t]);
	return (
		<div inert={blocked}>
			<RowList>
				<InputRow
					label={t("address")}
					value={address}
					onChange={(next) => {
						setAttempt(undefined);
						setAddress(next);
					}}
				/>
			</RowList>
			{root && (
				<SignInResume value="started-here">
					<SignInForm
						key={address}
						flow={flow}
						name="CLIProxyAPI"
						onDone={setAttempt}
						onUndone={() => setAttempt(undefined)}
						press="button"
					/>
				</SignInResume>
			)}
		</div>
	);
}

function Settings({ thing, held, readOnly }: ThingSettingsProps<typeof CLIProxyAPI, typeof read>) {
	const { t } = useMessages(messages);
	const { info, models, modelsRefreshedAt, promptCache } = held.data;
	const address = useWatch(held.can.configure?.address);
	const tier = useWatch(held.can.configure?.tier);
	const configure = readOnly ? undefined : held.can.configure;
	const manage = readOnly ? undefined : held.can.manage;
	const changing = useAction(configure);
	const refreshing = useAction(manage);
	const signing = useAction(manage);
	return (
		<Stack align="stretch" gap="small">
			<RowList>
				{address && <ValueRow label={t("address")} value={address} />}
				<ModelsRow providerName={info.providerName} models={models.rows} />
				<ModelsRefreshedRow
					refreshedAt={modelsRefreshedAt}
					refresh={
						manage && {
							pending: refreshing.pending,
							run: () => void refreshing.run((ctx) => manage.refreshModels({}, ctx)),
						}
					}
				/>
				{tier && (
					<PickRow<Tier>
						label={t("speed")}
						value={tier}
						presentation="dropdown"
						pending={changing.pending}
						options={[
							{ value: "standard", label: t("standard") },
							{ value: "priority", label: "Fast" },
							{ value: "ultrafast", label: "Ultra Fast" },
						]}
						onPick={configure && ((value) => changing.run((ctx) => configure.setTier({ tier: value }, ctx)))}
					/>
				)}
			</RowList>
			{tier && <RowNote>{t("cost")}</RowNote>}
			<ErrorLine text={refreshing.error ?? changing.error} />
			{manage && configure && address && (
				<SignInForm
					flow={flow}
					name="CLIProxyAPI"
					press="row"
					label={t("replace")}
					forThing={{ thing, start: (_method, ctx) => configure.startSignIn({}, ctx) }}
					onDone={(attempt) => void signing.run((ctx) => manage.signInAgain({ attempt }, ctx))}
				/>
			)}
			<ErrorLine text={signing.error} />
			<PromptCacheSettings provider={thing} promptCache={promptCache} set={manage?.setPromptCache} />
		</Stack>
	);
}

export default defineFacet((_host, self) => {
	thingPage(self, CLIProxyAPI, {
		title: messages.message("title"),
		icon: NeurologyIcon,
		views: [],
		configuration: true,
		make: { component: Make },
		status: {
			read: ["models"],
			component: function Status({ held }) {
				const { t } = useMessages(messages);
				return <Text>{t("status", held.data.models.rows.length)}</Text>;
			},
		},
		settings: { read, component: Settings },
	});
	self.contribute(Translations, messages.translations);
});
