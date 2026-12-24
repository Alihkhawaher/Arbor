/**
 * Which servers make and hear things for a session, and what their models can do: the media server in the settings, the
 * session's own server, and every other provider that says it can. No model is ever chosen here: the chat's model reads the
 * list and names one.
 */

import { dirname, join } from "node:path";
import type { Host, Provider, SessionInfo } from "../../api";
import { webAddress } from "../../net";
import { clip, type Fields, JsonFile, say, textOf, within } from "../util";
import type { VaultStore } from "../vault/store";
import { MediaServer, type Place, Refused } from "./server";

export const SERVER = "media.server";
const KEY = "media/key"; // In the vault, for that server.
const FRESH = 5 * 60_000;
const REST = 60_000; // A server that didn't answer is left alone for so long,
const LONG_REST = 60 * 60_000; // and one that has no such list, or not for this key, for longer.
const LONGEST_LIST = 45_000;
const LIST_WAITS = 8000; // For one server, when there are others.
const PATIENCE = 2000; // So long a turn waits for a server's first list, once.

export type Job = "picture" | "change" | "speech" | "transcript" | "video";
type Known = { at: number; models: Record<string, Fields | null> };
/** `name`: before its models where there are several servers. `isOther`: neither the session's own nor the one in the settings. */
type Offer = { url: string; name: string; isOther: boolean; models: Known["models"] };

const PAGES: Record<Job, RegExp> = {
	picture: /^images\/generations$/, change: /^images\/edits$/, speech: /^audio\/speech$/, transcript: /^audio\/transcriptions$/,
	video: /^videos/,
};
/** The `kind` of a model, and the words of its `can` that mean this work. */
const KINDS: Record<Job, [kind: string, can: RegExp]> = {
	picture: ["image", /^generate$/], change: ["image", /^(edit|reference)$/], speech: ["speech", /^speak$/],
	transcript: ["transcribe", /^transcribe$/], video: ["video", /^generate$/],
};
/** OpenAI's own names, for servers that list them without a word about what they do. */
const NAMES: Record<Job, RegExp> = {
	picture: /(^|\/)(gpt-image|chatgpt-image|dall-e)/, change: /(^|\/)(gpt-image|chatgpt-image|dall-e-2)/,
	speech: /(^|\/)(tts-1|gpt-[\w.-]+-tts)/,
	transcript: /(^|\/)(whisper|gpt-[\w.-]+-transcribe)/, video: /(^|\/)sora/,
};
/** Where a provider is when its address was left as it is. Others have no such endpoints, or their address is always given. */
const USUAL: Record<string, string> = { openai: "https://api.openai.com/v1", omni: "http://localhost:8080/v1" };

function does(job: Job, id: string, media: Fields | null): boolean {
	if (!media) return NAMES[job].test(id);
	const [kind, words] = KINDS[job];
	if (textOf(media.kind))
		return media.kind === kind && (
			!Array.isArray(media.can) || !media.can.length || media.can.some((can) => words.test(textOf(can)))
		);
	const page = textOf(media.endpoint).replace(/^\/?(v1\/)?/, "");
	return PAGES[job].test(page) || (job === "change" && page.startsWith("images/") && media.edits !== false);
}

const isNamed = (id: string) => (Object.keys(NAMES) as Job[]).some((job) => NAMES[job].test(id));
/** Of a provider that isn't the session's own only what it says itself that it does: work and costs go nowhere by a guess. */
const told = (isOther: boolean, models: Known["models"]) => (
	isOther ? Object.fromEntries(Object.entries(models).filter(([, media]) => media)) : models
);

/** As a server's address is typed: with or without its protocol, its `/v1` and a slash at the end. */
function addressOf(typed: string): string {
	const url = webAddress(typed);
	if (!url) return "";
	const { origin, pathname } = url;
	return `${origin}${pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|responses|models)$/, "") || "/v1"}`;
}

export class Offers {
	private readonly kept: JsonFile;
	private readonly bound: JsonFile; // The server that the key in the vault was typed in for: { server, changed }.
	private readonly resting = new Map<string, number>();
	private readonly asking = new Map<string, Promise<void>>();
	private readonly waited = new Set<string>(); // A turn has waited for these.
	private readonly refused = new Set<string>(); // They answered, but not with a list.
	private setting = "";
	private readonly leaving = new AbortController();
	private host: Host | null = null;

	constructor(file: string, private readonly vault: VaultStore) {
		this.kept = new JsonFile(file);
		this.bound = new JsonFile(join(dirname(file), "media-key.json"));
	}

	/** Asks every server that could have some, so that the first chat has their tools. */
	start(host: Host): void {
		this.host = host;
		this.setting = this.ofSettings();
		void this.ownerOf(this.setting).catch(() => {}); // Now, as the address may be another one when the key is needed.
		for (const url of this.all()) this.look(url);
	}

	/**
	 * Asks at once, however the last try ended, but only where the change may matter: some come often, and a server that is off
	 * would hold up a turn after each.
	 */
	renew(what: "providers" | "settings" | "vault"): void {
		if (!this.host) return;
		const now = this.ofSettings();
		if (what === "vault") void this.ownerOf(now).catch(() => {});
		const urls = what === "providers" ? this.all()
			: what === "vault" ? this.all().filter((url) => this.refused.has(url)) // It may be the key that was missing.
			: now === this.setting ? [] : [now];
		this.setting = now;
		for (const url of urls) {
			this.waited.delete(url);
			this.look(url, true);
		}
	}

	private all(): string[] {
		return [...new Set([...this.host!.providers().map((provider) => this.ofProvider(provider)), this.ofSettings()])];
	}

	/**
	 * Ends once it is known what there is for this session. For servers that don't answer it waits a short time, and only once.
	 */
	async ready(session: SessionInfo): Promise<void> {
		this.jobs(session); // Asks for what is missing.
		const open = this.servers(session).map(({ url }) => url)
			.filter((url) => this.asking.has(url) && !this.isKnown(url) && !this.waited.has(url));
		if (!open.length) return;
		await within(Promise.all(open.map((url) => this.asking.get(url))), PATIENCE, "").catch(() => {});
		for (const url of open) this.waited.add(url);
	}

	stop(): void {
		this.leaving.abort();
	}

	private ofProvider({ known, values }: Provider): string {
		return /anthropic|gemini/i.test(values.format ?? "") ? "" : addressOf(values.url?.trim() || USUAL[known] || "");
	}

	private ofSettings(): string {
		return addressOf(String(this.host?.setting(SERVER) ?? ""));
	}

	private models(url: string): Known["models"] {
		const { [url]: known } = this.kept.read() as Record<string, Known>;
		return known?.models ?? {};
	}

	private isKnown(url: string): boolean {
		return url in this.kept.read();
	}

	/** The servers for a session, each address once, with what is known of them: the user's choice first, then its own. */
	private servers(session: SessionInfo): Offer[] {
		const own = session.model?.provider;
		const providers = (this.host?.providers() ?? []).map((one) => (
			{ url: this.ofProvider(one), name: one.id, isOther: one.id !== own }
		));
		const all = [
			{ url: this.ofSettings(), name: "media", isOther: false },
			...providers.filter(({ isOther }) => !isOther), ...providers.filter(({ isOther }) => isOther),
		];
		return all.filter(({ url }, at) => url && all.findIndex((one) => one.url === url) === at)
			.map((one) => ({ ...one, models: told(one.isOther, this.models(one.url)) }));
	}

	/** Those that have something to offer; without any, the first that could have. */
	private offers(session: SessionInfo): Offer[] {
		const all = this.servers(session);
		const some = all.filter(({ models }) => Object.keys(models).length);
		return some.length ? some : all.filter(({ isOther }) => !isOther).slice(0, 1);
	}

	/** What there is a model for, as far as is known now. What is old is asked for again meanwhile. */
	jobs(session: SessionInfo): Job[] {
		const all = this.servers(session);
		// One of the others that had nothing is asked again at the next start, or when a provider changes.
		for (const { url, isOther, models } of all)
			if (!isOther || !this.isKnown(url) || Object.keys(models).length) this.look(url);
		const models = this.offers(session).flatMap(({ models }) => Object.entries(models));
		return (Object.keys(KINDS) as Job[]).filter((job) => models.some(([id, media]) => does(job, id, media)));
	}

	/**
	 * Where a model is that was named as the list has it, its own name there, and what the server said of it: null when it said
	 * nothing. One that nobody has goes to the server that was named with it, else to the first, which says what is wrong.
	 */
	find(session: SessionInfo, named: string): { url: string; model: string; about: Fields | null } {
		const all = this.offers(session).map(({ url, name, models }) => {
			const model = named.startsWith(`${name}/`) ? named.slice(name.length + 1) : named;
			return { url, model, has: Object.hasOwn(models, model), about: models[model] ?? null };
		});
		const found = all.find(({ has }) => has) ?? all.find(({ model }) => model !== named) ?? all[0];
		if (!found)
			throw new Error(
				"This session has no server for pictures, speech and video. The user can set one in the settings, under Media."
			);
		return found;
	}

	/** Asks for the list behind everybody's back when it is old, or `now`. */
	private look(url: string, now = false): void {
		const { [url]: known } = this.kept.read() as Record<string, Known>;
		if (!url || (!now && Date.now() < (this.resting.get(url) ?? (known?.at ?? 0) + FRESH))) return;
		this.resting.set(url, Date.now() + REST); // Nobody else asks until then.
		this.refused.delete(url);
		const asking: Promise<void> = this.place(url).then(
			(place) => this.read(new MediaServer(place, this.leaving.signal), url)
		).then(() => {}, (error: unknown) => {
			// Unless it was asked anew meanwhile, with another key.
			if (this.asking.get(url) !== asking || !(error instanceof Refused) || error.status >= 500) return;
			this.resting.set(url, Date.now() + LONG_REST);
			this.refused.add(url);
		}).finally(() => {
			if (this.asking.get(url) === asking) this.asking.delete(url);
		});
		this.asking.set(url, asking);
	}

	private async read(server: MediaServer, url: string): Promise<Known["models"]> {
		const models = await server.models();
		const useful = Object.entries(models).filter(([id, media]) => media || isNamed(id));
		this.kept.change((all) => void (all[url] = { at: Date.now(), models: Object.fromEntries(useful) }));
		this.resting.delete(url);
		return models;
	}

	/**
	 * For which server the vault's key is: the one that stood in the settings when it was typed in. Empty: there is no key. When
	 * the
	 * address changes in the moment of the first look, nobody can tell, and the key is for none.
	 */
	private async ownerOf(url: string): Promise<string> {
		const { changed } = (url ? await this.vault.list() : []).find(({ name }) => name === KEY) ?? {};
		if (!changed) return "";
		if (this.bound.read().changed !== changed)
			this.bound.change((all) => void Object.assign(all, {
				server: url === this.ofSettings() ? new URL(url).origin : "another address", changed,
			}));
		return textOf(this.bound.read().server);
	}

	/** With the key only when it still is this address's once the vault has answered: both may be changed meanwhile. */
	private async place(url: string): Promise<Place> {
		if (url === this.ofSettings()) {
			const owner = await this.ownerOf(url);
			if (owner && owner !== new URL(url).origin)
				return { url, key: "", why: `The key ${KEY} in the vault was given for ${owner}, so it wasn't sent. The user has `
					+ `to type `
					+ `in the one for this server.` };
			const key = owner && ((await this.vault.get(KEY, "media")) ?? "");
			if (key) return { url, key: url === this.ofSettings() ? key : "" };
		}
		const own = this.host?.providers().find((provider) => this.ofProvider(provider) === url);
		const server = own && await this.host?.server(own.id);
		return { url, key: (server && this.ofProvider(server.provider) === url && server.secrets.key) || "" };
	}

	/** The server for one call, for the model that was named. */
	async server(session: SessionInfo, signal: AbortSignal, show: (text: string) => void, named = ""): Promise<MediaServer> {
		for (;;) {
			const { url } = this.find(session, named);
			const place = await this.place(url);
			if (url === this.find(session, named).url) return new MediaServer(place, signal, show);
		}
	}

	/**
	 * The lists as the servers give them now, as what is loaded changes all the time: a line for each model that does the work,
	 * with its server's name before it when there are several.
	 */
	async list(session: SessionInfo, signal: AbortSignal, job?: Job): Promise<string> {
		this.find(session, ""); // Fails when there is none.
		const offers = this.offers(session);
		const failed: string[] = [];
		const lists = await Promise.all(offers.map(async ({ url, name, isOther }) => {
			try {
				const asking = this.place(url).then((place) => this.read(new MediaServer(place, signal), url));
				const isOne = offers.length === 1;
				const models = Object.entries(told(isOther, await (isOne ? asking : within(asking, LIST_WAITS, "it doesn't answer"))));
				return models.map(([id, media]) => [isOne ? id : `${name}/${id}`, id, media] as const);
			} catch (error) {
				signal.throwIfAborted();
				if (offers.length === 1) throw error;
				failed.push(`${name} can't be asked now: ${say(error)}`);
				return [];
			}
		}));
		const all = lists.flat();
		const media = all.filter(([, id, media]) => (job ? does(job, id, media) : media || isNamed(id)));
		const shown = media.length ? media : all.filter(([, , media]) => media);
		const lines = shown.some(([, , media]) => media)
			? shown.map(([name, , media]) => (media ? `${name}: ${JSON.stringify(media)}` : name))
			: ["The server doesn't say what its models do. Its models: "
				+ `${clip((job && media.length ? media : all).map(([name]) => name).join(", "), LONGEST_LIST) || "none"}`];
		return clip([...failed, ...lines].join("\n"), LONGEST_LIST);
	}
}
