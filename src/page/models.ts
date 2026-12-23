/** The models the user can choose from, of every provider that is set up, asked for once for all of the page. */

import type { ModelInfo, ModelRef, Provider } from "../api";
import { arbor, say, Store } from "./program";
import type { Option } from "./parts/choice";
import { short } from "./say";
import { useEffect, useMemo } from "./view";

export interface Offered {
	provider: Provider;
	models: ModelInfo[];
	/** Why its list couldn't be had. */
	problem: string;
}
const offered = new Store<Offered[] | null>(null);
let loading = false;

/** Asks every provider for its models, side by side; one that doesn't answer keeps nobody waiting. */
export async function loadModels(fresh = false): Promise<void> {
	loading = true;
	try {
		const providers = await arbor.backend.providers();
		const list: Offered[] = providers.map((provider) => ({ provider, models: offered.value?.find((each) => each.provider.id === provider.id)?.models ?? [], problem: "" }));
		offered.set(list);
		await Promise.all(
			providers.map(async (provider, at) => {
				const got = await arbor.backend.models(provider.id, fresh).then((models) => ({ models, problem: "" }), (error) => ({ models: [], problem: String(error.message ?? error) }));
				list[at] = { provider, ...got };
				offered.set([...list]);
			}),
		);
	} catch (error) {
		say(error);
	}
}
/** Null until the providers are known. */
export function useOffered(): Offered[] | null {
	useEffect(() => {
		if (!loading) void loadModels();
		return arbor.listen((event) => event.type === "changed" && event.what === "providers" && void loadModels());
	}, []);
	return offered.use();
}

/** "provider/model", as the settings have it. The provider's id has no slash. */
export const nameOfRef = (ref: ModelRef | null): string => (ref ? `${ref.provider}/${ref.model}` : "");
export function refOf(name: string): ModelRef | null {
	const at = name.indexOf("/");
	return at > 0 ? { provider: name.slice(0, at), model: name.slice(at + 1) } : null;
}
export const modelOf = (list: Offered[] | null, ref: ModelRef | null): ModelInfo | undefined =>
	list?.find(({ provider }) => provider.id === ref?.provider)?.models.find(({ id }) => id === ref?.model);

/** For a `Choice`. The one that is chosen is among them, also when its server doesn't answer now. */
export function useModelOptions(chosen: string): Option[] {
	const list = useOffered();
	return useMemo(() => {
		const options: Option[] = (list ?? []).flatMap(({ provider, models }) =>
			models.map((model) => ({
				value: `${provider.id}/${model.id}`,
				label: model.name,
				group: provider.name,
				end: [model.context && short(model.context), model.takes.includes("image") && "sees pictures"].filter(Boolean).join(", "),
			})),
		);
		if (chosen && !options.some(({ value }) => value === chosen)) options.unshift({ value: chosen, label: refOf(chosen)?.model ?? chosen });
		return options;
	}, [list, chosen]);
}
