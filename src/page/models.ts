/** The models the user can choose from, of every provider that is set up, asked for once for all of the page. */

import { ModelError, type ModelInfo, type ModelRef, type Provider } from "../api";
import { arbor, say, Store } from "./program";
import type { Group, Option } from "./parts/choice";
import { short } from "./say";
import { useEffect, useMemo } from "./view";

export interface Offered {
	provider: Provider;
	models: ModelInfo[];
	/** Its answer isn't there yet. */
	asked: boolean;
	/** Why its list couldn't be had. */
	problem: string;
	/** It is there and still loads its model: it is asked until it says something else. */
	loads: boolean;
}
export const LOADS = "The server is there and still loads its model";
const ASK_AGAIN = 2000;

const offered = new Store<Offered[] | null>(null);
let loading = false;

/** The newest question to each provider. What an earlier one still brings may be of an address that isn't its own any more. */
const asks = new Map<string, { answer: Promise<ModelInfo[]>; loads: boolean }>();
/** What a provider offers. Whoever asked before gets this answer, too. `fresh`: the server is asked, not what is known of it. */
export function askModels(id: string, fresh: boolean): Promise<ModelInfo[]> {
	const ask = { loads: asks.get(id)?.loads ?? false, answer: go() };
	asks.set(id, ask);
	return ask.answer;

	async function go(): Promise<ModelInfo[]> {
		for (let now = fresh || (asks.get(id)?.loads ?? false); ; now = true) {
			const got = await arbor.backend.models(id, now).then((models) => ({ models }), (error) => ({ error }));
			let newest = asks.get(id);
			if (newest && newest !== ask) return newest.answer;
			const failed = "error" in got ? got.error : null;
			ask.loads = failed instanceof ModelError && failed.loads;
			const news = { asked: false, models: "models" in got ? got.models : [], problem: failed && !ask.loads ? String(failed.message ?? failed) : "", loads: ask.loads };
			offered.set(offered.value?.map((each) => (each.provider.id === id ? { ...each, ...news } : each)) ?? null);
			if (failed && !ask.loads) throw failed;
			if (!ask.loads) return news.models;
			await new Promise((done) => setTimeout(done, ASK_AGAIN));
			newest = asks.get(id);
			if (newest && newest !== ask) return newest.answer;
		}
	}
}
const placeOf = ({ known, values }: Provider) => JSON.stringify([known, Object.entries(values).sort()]);
/** Asks every provider for its models, side by side; one that doesn't answer keeps nobody waiting. */
export async function loadModels(fresh = false): Promise<void> {
	loading = true;
	try {
		const providers = await arbor.backend.providers();
		offered.set(providers.map((provider) => {
			const before = offered.value?.find((each) => each.provider.id === provider.id);
			// At another address nothing of the one before is right.
			if (before && placeOf(before.provider) === placeOf(provider)) return { ...before, provider };
			return { provider, models: [], asked: true, problem: "", loads: false };
		}));
		await Promise.all(providers.map(({ id }) => askModels(id, fresh).catch(() => [])));
	} catch (error) {
		say(error);
	}
}
/** Null until the providers are known. */
export function useOffered(): Offered[] | null {
	useEffect(() => {
		if (loading) return;
		void loadModels();
		// Once for the page, and as long as it is there.
		arbor.listen((event) => event.type === "changed" && event.what === "providers" && void loadModels());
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

/** Where it is: its host and port, or its region. */
function addressOf({ url = "", region = "" }: Provider["values"]): string {
	try {
		return url ? new URL(/^\w+:\/\//.test(url) ? url : `http://${url}`).host : region;
	} catch {
		return url;
	}
}
/** What to call one that is added: as its kind, unless `others` has one of that name. */
export function nameFor(kind: string, values: Provider["values"], others: readonly Provider[]): string {
	const isFree = (name: string) => !others.some((each) => each.name === name);
	const address = addressOf(values);
	const names = [kind, ...(address ? [`${kind}, ${address}`] : []), ...others.map((_, at) => `${kind} ${at + 2}`)];
	return names.find(isFree) ?? kind;
}
/** The name each is shown by. Those of one name have their address beside it, and their id where that is the same, too. */
export function titlesOf(providers: readonly Provider[]): Map<string, string> {
	const alike = (one: Provider, of: (each: Provider) => string) => providers.some((each) => each !== one && of(each) === of(one));
	const placed = ({ name, values, id }: Provider) => `${name}, ${addressOf(values) || id}`;
	return new Map(providers.map((one) => [one.id, !alike(one, ({ name }) => name) ? one.name : !alike(one, placed) ? placed(one) : `${one.name}, ${one.id}`]));
}

/** Why this model can't be used: its provider was removed. Null while the providers aren't known. */
export const goneOf = (list: Offered[] | null, ref: ModelRef | null): string | null =>
	ref && list && !list.some(({ provider }) => provider.id === ref.provider) ? "The provider of this model is not set up any more. Choose another model." : null;

/** For a `Choice`. The one that is chosen is among them, also when its server doesn't answer now or its provider is gone. */
export function useModelOptions(chosen: string): { options: Option[]; groups: Group[] } {
	const list = useOffered();
	return useMemo(() => {
		const options: Option[] = (list ?? []).flatMap(({ provider, models }) =>
			models.map((model) => ({
				value: `${provider.id}/${model.id}`,
				label: model.name,
				group: provider.id,
				end: [model.context && short(model.context), model.takes.includes("image") && "sees pictures"].filter(Boolean).join(", "),
			})),
		);
		if (chosen && !options.some(({ value }) => value === chosen)) {
			const ref = refOf(chosen);
			const name = ref?.model ?? chosen;
			const wrong = goneOf(list, ref);
			options.unshift(wrong ? { value: chosen, label: `Provider gone: ${name}`, wrong } : { value: chosen, label: name, group: list ? ref?.provider : undefined });
		}
		const noteOf = ({ models, asked, problem, loads }: Offered) =>
			loads ? `${LOADS[0].toLowerCase()}${LOADS.slice(1)}` : problem || (models.length ? undefined : asked ? "asks the server" : "has no models");
		const titles = titlesOf((list ?? []).map(({ provider }) => provider));
		return { options, groups: (list ?? []).map((each) => ({ id: each.provider.id, name: titles.get(each.provider.id) ?? "", note: noteOf(each) })) };
	}, [list, chosen]);
}
