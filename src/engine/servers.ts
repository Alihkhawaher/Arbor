/** The providers the user set up, what they offer, and which model a session gets when nobody says. */

import {
	type Host, type Message, ModelError, type ModelInfo, type ModelRef, type Models, modelsNamed, type Provider, providerSecret, type Secrets, type Server,
	type SettingValue, type Thinking, type Usage,
} from "../api";
import { webAddress } from "../net";
import { newId } from "./disk";
import type { Saved, Store } from "./store";

/** How long tries go on. The tests make it shorter. */
export const patience = {
	first: 1_000, longest: 30_000, // The wait before the second try, which then doubles, up to this.
	lost: 5, busy: 20, // So many more tries.
	loads: 2_000, // Between two looks at a server that loads its model: that takes minutes, and nothing is wrong.
	stop: 1_000, // For a tool to end by itself after a stop.
};
/** Beside the settings, but none of them: no screen shows it. */
const CHOSEN = "models.chosen";
const IS_OLD = 10 * 60_000;
const ASK_AGAIN = 60_000;
/** For what a turn wants to know of its model, at most. */
const TURN_WAITS = 5_000;

/** Null: it isn't worth another try, or there were enough. */
export function waitFor(error: ModelError, tries: number): number | null {
	if (error.loads) return patience.loads;
	if (error.kind !== "lost" && error.kind !== "busy") return null;
	if (tries >= patience[error.kind]) return null;
	return error.wait > 0 ? Math.min(error.wait, 120_000) : Math.min(patience.first * 2 ** tries, patience.longest);
}

export const toModelError = (error: unknown): ModelError =>
	error instanceof ModelError ? error : new ModelError("refused", error instanceof Error ? error.message : String(error));

/** Resolves after `ms`, or at once when it is stopped. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((done) => {
		if (signal.aborted) return done();
		const end = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", end);
			done();
		};
		const timer = setTimeout(end, ms);
		signal.addEventListener("abort", end);
	});
}

/**
 * Where a provider's secrets go to: whoever changes this address would have them sent there. Some hosts are made of the user's region or
 * resource (the `{…}` in the table of `src/models`), and some kinds have an address of their own, on this computer too. A field that
 * would name a program belongs here as well.
 */
function hostOf({ known, values: { url = "", region = "", resource = "" } = {} }: Provider): string {
	return JSON.stringify([webAddress(url)?.origin ?? url, region, resource, known]);
}
const readable = (host: string) => (JSON.parse(host) as string[]).slice(0, 3).filter(Boolean).join(", ") || "its usual address";
/** As Arbor makes them. Another one, written into the file, could name a secret of something else. */
const ID = /^[\w.-]+$/;
const sealOf = (id: string) => `provider ${id}`;

export class Servers {
	/** The lists that are asked for right now, and when a provider was asked last, by its mark: one that was changed since is another one. */
	readonly #asking = new Map<string, Promise<ModelInfo[]>>();
	readonly #asked = new Map<string, number>();
	/** Those, by their marks, whose keys were given for another host. */
	readonly #strange = new Set<string>();
	#binding: Promise<unknown> | null = null;

	constructor(
		private readonly store: Store, private readonly api: Models, private readonly secrets: Secrets,
		private readonly setting: (key: string) => SettingValue, private readonly changed: () => void,
	) {
		if (store.providers.get().some(({ secrets }) => secrets.length)) this.#bind().catch(() => {}); // Who needs it hears why it failed.
	}

	/** Once, at the first start: the keys from before Arbor sealed their host are for the address that they have then. */
	#bind(): Promise<unknown> {
		this.#binding ??= this.secrets.once("provider keys", async () => {
			const seals = new Map<string, string>();
			this.store.providers.fresh();
			for (const one of this.store.providers.whole())
				if (one.secrets.length && ID.test(one.id))
					seals.set(`${one.id} ${hostOf(one)}`, await this.secrets.sealed(sealOf(one.id), hostOf(one)));
			if (!seals.size) return;
			this.store.providers.change((list) =>
				list.map((one) => ({ keyFor: seals.get(`${one.id} ${hostOf(one)}`), ...one })));
		}).catch((error) => {
			this.#binding = null;
			throw error;
		});
		return this.#binding;
	}

	/** The host that its keys were given for; null when nobody can tell. */
	async #keyFor({ id, keyFor }: Saved): Promise<string | null> {
		return keyFor ? this.secrets.unsealed(sealOf(id), keyFor) : null;
	}

	/** For the pages. A key for another host is none for this one, so the form asks for it. */
	shown(): Provider[] {
		return this.store.providers.whole().map(({ saved, keyFor, ...provider }) =>
			this.#strange.has(this.store.markOf(provider.id) ?? "") ? { ...provider, secrets: [] } : provider);
	}

	/** Whether it is set up, or nobody can say, as the file can't be read. */
	has(id: string): boolean {
		return this.store.providers.get().some((one) => one.id === id) || this.store.providers.problem !== "";
	}

	provider(id: string): Saved {
		const provider = this.store.providers.fresh().find((one) => one.id === id) ?? this.store.providers.whole().find((one) => one.id === id);
		if (!provider) throw new Error(`The provider "${id}" is not set up any more. Choose another model.`);
		return provider;
	}

	/**
	 * The address and its keys. Saved anew while the vault answered, these could be of two addresses: then it begins anew. When the address
	 * was changed in the file, it fails: a key goes only to the host that the user gave it for.
	 */
	async server(id: string): Promise<Server> {
		for (;;) {
			if (this.provider(id).secrets.length) await this.#bind();
			const provider = this.provider(id);
			const secrets: Record<string, string> = {};
			const owner = provider.secrets.length ? await this.#keyFor(provider) : null;
			const isStrange = provider.secrets.length > 0 && owner !== hostOf(provider);
			for (const field of isStrange ? [] : provider.secrets) {
				const value = await this.secrets.get(providerSecret(id, field), "models");
				if (value) secrets[field] = value;
			}
			if (JSON.stringify(this.provider(id)) !== JSON.stringify(provider)) continue;
			if (!isStrange) return { provider, secrets };
			const mark = this.store.markOf(id) ?? "";
			if (!this.#strange.has(mark)) {
				this.#strange.add(mark);
				this.changed();
			}
			throw new ModelError("key", `The key of ${provider.name} was given for ${owner ? readable(owner) : "another address"}, so it wasn't sent to `
				+ `${readable(hostOf(provider))}. Type it in again in the settings, under Providers, or put the old address back.`);
		}
	}

	/**
	 * For another address the old keys go first, then the address changes, then the new keys come: whenever somebody looks, or it breaks
	 * off, a key may be missing, but none is there for the wrong address.
	 */
	async save(given: Provider, secrets: Record<string, string>): Promise<Provider> {
		const known = this.api.known.find(({ id }) => id === given.known);
		if (!known) throw new Error(`Arbor knows no provider "${given.known}".`);
		const values = Object.fromEntries(
			Object.entries(given.values)
				.map(([key, value]) => [key, value.trim()])
				.filter(([, value]) => value),
		);
		const name = given.name.trim() || known.name;
		const has = this.store.providers.fresh().find((one) => one.id === given.id)?.secrets.length;
		if (has || Object.values(secrets).some((value) => value.trim())) await this.#bind();
		const all = this.store.providers.fresh();
		this.store.providers.whole(); // With a broken file nothing can be saved, so no key goes.
		const id = given.id || freeId(name, all.map((one) => one.id));
		if (!ID.test(id)) throw new Error('The id of a provider has only letters, digits, ".", "_" and "-".');
		const before = all.find((one) => one.id === id);
		const { account } = given;
		const provider: Provider = { id, name, known: known.id, values, secrets: [], ...(account && { account }) };
		const host = hostOf(provider);
		// Changed in the file, it has another host than its keys already.
		const moves = before !== undefined && (hostOf(before) !== host || (before.secrets.length > 0 && await this.#keyFor(before) !== host));
		if (before && !moves) provider.secrets.push(...before.secrets);
		const typedNow = new Map<string, string | null>();
		for (const { key, secret } of known.fields) {
			if (!secret) continue;
			const typed = secrets[key]?.trim();
			if (typed === undefined) continue;
			provider.secrets = provider.secrets.filter((one) => one !== key);
			if (typed) provider.secrets.push(key);
			typedNow.set(key, typed || null);
		}
		const missing = known.fields.find(
			({ key, required, secret }) => required && !(secret ? provider.secrets.includes(key) : values[key]),
		);
		if (missing) throw new Error(`"${missing.label}" is missing.`);
		const isNew = account && account !== before?.account;
		if (isNew && !this.api.take?.(account, known.id)) throw new Error("This sign-in is over. Choose the account again.");
		const keyFor = provider.secrets.length ? await this.secrets.sealed(sealOf(id), host) : undefined;
		const write = (next: Provider, was: string | null) =>
			this.store.providers.change((list) => {
				const now = list.find((one) => one.id === id);
				if (now ? ![was, host].includes(hostOf(now)) : was)
					throw new Error("This provider was changed in another window at the same time. Look at it there, then save it again.");
				const saved: Saved = { ...next, saved: newId(), keyFor: next.secrets.length ? keyFor : undefined };
				return now ? list.map((one) => (one === now ? saved : one)) : [...list, saved];
			});
		try {
			if (moves) {
				for (const field of before.secrets) await this.secrets.set(providerSecret(id, field), null, "settings");
				write({ ...provider, secrets: [] }, hostOf(before));
			}
			for (const [key, value] of typedNow) await this.secrets.set(providerSecret(id, key), value, "settings");
			write(provider, before ? host : null);
		} catch (error) {
			if (isNew) await this.#leave(provider);
			const now = this.store.providers.fresh().find((one) => one.id === id);
			if (!now || hostOf(now) !== host)
				for (const key of typedNow.keys()) await this.secrets.set(providerSecret(id, key), null, "settings");
			throw error;
		} finally {
			this.#forget(id);
			this.changed();
		}
		if (before) await this.#leave(before);
		return provider;
	}

	/** An own sign-in that no provider has any more goes. */
	async #leave({ account, known }: Provider) {
		if (account && !this.store.providers.fresh().some((one) => one.account === account)) await this.api.forget?.(account, known);
	}

	async remove(id: string) {
		const provider = this.provider(id);
		for (const field of provider.secrets) await this.secrets.set(providerSecret(id, field), null, "settings");
		this.store.providers.change((list) => list.filter((one) => one.id !== id));
		this.#forget(id);
		this.changed();
		await this.#leave(provider);
	}

	/** Without those that one signs in to with an account, and those whose key can be one half of two, as at AWS: it would come to stand beside the wrong half. */
	async keyed(): ReturnType<Host["keyed"]> {
		await this.#bind();
		this.store.providers.fresh();
		return (await Promise.all(this.store.providers.whole().map(async (one) => {
			const secrets = this.api.known.find(({ id }) => id === one.known)?.fields.filter(({ secret }) => secret).map(({ key }) => key) ?? [];
			const address = [...new Set([...secrets, ...one.secrets])].join() === "key" ? this.api.origin(one) : null;
			const strange = one.secrets.length > 0 && (await this.#keyFor(one)) !== hostOf(one);
			return address ? [{ id: one.id, address, has: one.secrets.includes("key"), strange }] : [];
		}))).flat();
	}

	/** Its address stays, so all is done in one step. Without a key that it needs it stays set up, and asks for one when it is used. */
	setKey: Host["setKey"] = async (id, address, has, write) => {
		await this.#bind();
		const before = this.store.providers.fresh().find((one) => one.id === id);
		const there = (await this.keyed()).find((one) => one.id === id);
		const isSame = (now?: Saved) => now && there?.address === address && !there.strange && JSON.stringify(now) === JSON.stringify(before);
		const keyFor = before && (await this.secrets.sealed(sealOf(id), hostOf(before)));
		try {
			this.store.providers.change((list) => {
				const now = list.find((one) => one.id === id);
				if (!now || !isSame(now)) throw new Error("Its server was changed meanwhile. Sync again.");
				write();
				const secrets = [...now.secrets.filter((one) => one !== "key"), ...(has ? ["key"] : [])];
				return list.map((one) => (one === now ? { ...now, secrets, saved: newId(), keyFor: secrets.length ? keyFor : undefined } : one));
			});
		} finally {
			this.#forget(id);
			this.changed();
		}
	};

	#forget(id: string) {
		if (this.store.models.get()[id]) this.store.models.change(({ [id]: _, ...others }) => others);
	}

	/** What a provider offers; `fresh`: asked now, else as it said within the last minutes, or at last when it can't be reached. */
	async models(id: string, fresh: boolean): Promise<ModelInfo[]> {
		const known = this.store.offers(id);
		if (!fresh && known && Date.now() - known.at < IS_OLD) return known.models;
		try {
			return await this.#ask(id);
		} catch (error) {
			if (!fresh && known) return known.models;
			throw error;
		}
	}

	#ask(id: string): Promise<ModelInfo[]> {
		const of = this.store.markOf(id) ?? "";
		const other = this.#asking.get(of);
		if (other) return other;
		this.#asked.set(of, Date.now());
		const ask = async () => {
			const server = await this.server(id);
			const seen = new Set<string>(); // Some servers name one twice.
			const models = (await this.api.list(server, AbortSignal.timeout(30_000))).filter(({ id }) => !seen.has(id) && seen.add(id));
			// Saved anew or removed meanwhile, maybe in another window: this is what a server says that isn't the provider's any more.
			if (this.store.markOf(id) === of) this.store.models.change((all) => ({ ...all, [id]: { at: Date.now(), models, of } }));
			return models;
		};
		const asking = ask().finally(() => this.#asking.delete(of));
		this.#asking.set(of, asking);
		return asking;
	}

	/** A server refused a level of thinking that its list has: these are left. */
	lost({ provider, model }: ModelRef, thinking: Thinking[]) {
		const known = this.store.offers(provider);
		if (!known) return;
		const models = known.models.map((one) => (one.id === model ? { ...one, thinking } : one));
		this.store.models.change((all) => ({ ...all, [provider]: { ...known, models } }));
		this.changed();
	}

	/** What is known of a model. A server not asked yet is asked now, for a few seconds; an old answer is made new beside the work. */
	async info(ref: ModelRef, signal: AbortSignal): Promise<ModelInfo> {
		const known = this.store.model(ref);
		const of = this.store.markOf(ref.provider) ?? "";
		const isNew = known && known.info.context > 0 && Date.now() - known.at < IS_OLD;
		if (!isNew && Date.now() - (this.#asked.get(of) ?? 0) > ASK_AGAIN) this.#ask(ref.provider).catch(() => {});
		if (known) return known.info;
		const asking = this.#asking.get(of);
		if (asking) await Promise.race([asking.catch(() => {}), pause(TURN_WAITS, signal)]);
		return this.store.model(ref)?.info ?? {
			id: ref.model, name: ref.model, context: 0, maxOutput: 0, takes: [], tools: true, thinking: [], price: null,
		};
	}

	/** The models that a name means, on the provider that it begins with or on all. `silent`: those that couldn't say what they have. */
	async named(words: string): Promise<{ found: ModelRef[]; silent: string[] }> {
		const silent: string[] = [];
		const all = this.store.providers.get();
		const own = all.filter(({ id }) => words.trim().startsWith(`${id}/`));
		const offered = await Promise.all((own.length ? own : all).map(async ({ id }) =>
			({ provider: id, models: await this.models(id, false).catch(() => (silent.push(id), [])) })));
		return { found: modelsNamed(words, offered), silent };
	}

	/** The one of the settings, else the one the user chose last, else the first with tools that is known. */
	usual(): ModelRef | null {
		const providers = this.store.providers.get();
		for (const text of [this.setting("models.default"), this.store.setting(CHOSEN)]) {
			const ref = readRef(String(text ?? ""));
			if (ref && providers.some(({ id }) => id === ref.provider)) return ref;
		}
		for (const { id } of providers) {
			const first = this.store.offers(id)?.models.find(({ tools }) => tools);
			if (first) return { provider: id, model: first.id };
		}
		return null;
	}

	/** The same; providers that nobody has asked yet for their models are asked. */
	async find(): Promise<ModelRef | null> {
		for (const { id } of this.store.providers.get()) {
			const usual = this.usual();
			if (usual) return usual;
			await this.models(id, false).catch(() => {});
		}
		return this.usual();
	}

	/** The user chose this one for a session. */
	chose({ provider, model }: ModelRef) {
		if (!this.has(provider)) return;
		const text = `${provider}/${model}`;
		try {
			if (this.store.setting(CHOSEN) !== text) this.store.set(CHOSEN, text);
		} catch {
			// The settings can't be written: the page says why where it shows them, and the session has its model.
		}
	}

	/** One question outside of any chat. */
	async complete(ref: ModelRef, { text, files }: Message, signal: AbortSignal, used: (usage: Usage) => void): Promise<string> {
		const server = await this.server(ref.provider);
		const model = await this.info(ref, signal);
		const messages = [{ role: "user" as const, text, files }];
		const request = { model, system: "", tools: [], messages, thinking: "default" as const, maxOutput: null, session: "" };
		for (let tries = 0; ;) {
			try {
				const answer = await this.api.send(server, request, signal, () => {});
				used(answer.usage);
				if (!answer.text.trim()) throw new Error("The model gave no answer.");
				return answer.text;
			} catch (error) {
				if (!(error instanceof ModelError)) throw error;
				if (error.usage) used(error.usage);
				const wait = error.loads || tries < 3 ? waitFor(error, tries) : null;
				if (wait === null || signal.aborted) throw error;
				if (!error.loads) tries++;
				await pause(wait, signal);
			}
		}
	}
}

/** "provider/model": a provider's id has no slash, a model's may. */
export function readRef(text: string): ModelRef | null {
	const at = text.indexOf("/");
	return at > 0 && at < text.length - 1 ? { provider: text.slice(0, at), model: text.slice(at + 1) } : null;
}

function freeId(name: string, taken: string[]): string {
	const plain = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "server";
	let id = plain;
	for (let n = 2; taken.includes(id); n++) id = `${plain}-${n}`;
	return id;
}
