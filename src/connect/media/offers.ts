/**
 * Which server makes and hears things for a session, and what its models can do: the session's own server when it lists such
 * models, else the media server in the settings. No model is ever chosen here: the chat's model reads the list and names one.
 */

import { dirname, join } from "node:path";
import type { Host, Provider, SessionInfo } from "../../api";
import { nearby } from "../../net";
import { clip, type Fields, isFields, JsonFile, textOf, within } from "../util";
import type { VaultStore } from "../vault/store";
import { MediaServer, type Place, Refused } from "./server";

export const SERVER = "media.server";
const KEY = "media/key"; // In the vault, for that server.
const FRESH = 5 * 60_000;
const REST = 60_000; // A server that didn't answer is left alone for so long,
const LONG_REST = 60 * 60_000; // and one that has no such list, or not for this key, for longer.
const LONGEST_LIST = 45_000;
const PATIENCE = 2000; // So long a turn waits for a server's first list, once.

export type Job = "picture" | "change" | "speech" | "transcript" | "video";
type Known = { at: number; models: Record<string, Fields | null> };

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

/** As a server's address is typed: with or without its protocol, its `/v1` and a slash at the end. */
function addressOf(typed: string): string {
	const full = /^\w+:\/\//.test(typed) ? typed : `${nearby(`http://${typed}`) ? "http" : "https"}://${typed}`;
	if (!typed || !URL.canParse(full)) return "";
	const { origin, pathname } = new URL(full);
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
	 * Ends once it is known what there is for this session. For a server that doesn't answer it waits a short time, and only once.
	 */
	async ready(session: SessionInfo): Promise<void> {
		this.jobs(session); // Asks for what is missing.
		const end = Date.now() + PATIENCE;
		for (const url of this.addresses(session)) {
			const asking = this.asking.get(url);
			if (asking && !this.isKnown(url) && !this.waited.has(url)) {
				await within(asking, end - Date.now(), "").catch(() => {});
				this.waited.add(url);
			}
			if (Object.keys(this.models(url)).length) return;
		}
	}

	stop(): void {
		this.leaving.abort();
	}

	private ofProvider({ known, values }: Provider): string {
		return /anthropic|gemini/i.test(values.format ?? "") ? "" : addressOf(values.url?.trim() || USUAL[known] || "");
	}

	private ofSettings(): string {
		return addressOf(String(this.host?.setting(SERVER) ?? "").trim());
	}

	private models(url: string): Known["models"] {
		const { [url]: known } = this.kept.read() as Record<string, Known>;
		return known?.models ?? {};
	}

	private isKnown(url: string): boolean {
		return url in this.kept.read();
	}

	/** The session's own server, and the one in the settings. */
	private addresses(session: SessionInfo): string[] {
		const own = this.host?.providers().find(({ id }) => id === session.model?.provider);
		return [own ? this.ofProvider(own) : "", this.ofSettings()].filter(Boolean);
	}

	/** The address of the server for a session: the first of both that has something to offer. */
	private address(session: SessionInfo): string {
		const both = this.addresses(session);
		return both.find((url) => Object.keys(this.models(url)).length) ?? both.at(-1) ?? "";
	}

	/** What there is a model for, as far as is known now. What is old is asked for again meanwhile. */
	jobs(session: SessionInfo): Job[] {
		for (const url of this.addresses(session)) this.look(url);
		const models = Object.entries(this.models(this.address(session)));
		return (Object.keys(KINDS) as Job[]).filter((job) => models.some(([id, media]) => does(job, id, media)));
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
		const useful = Object.entries(models).filter(
			([id, media]) => media || (Object.keys(NAMES) as Job[]).some((job) => NAMES[job].test(id))
		);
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
			return { url, key: url === this.ofSettings() ? key : "" };
		}
		const own = this.host?.providers().find((provider) => this.ofProvider(provider) === url);
		const server = own && await this.host?.server(own.id);
		return { url, key: (server && this.ofProvider(server.provider) === url && server.secrets.key) || "" };
	}

	/** The server for one call. */
	async server(session: SessionInfo, signal: AbortSignal, show: (text: string) => void): Promise<MediaServer> {
		for (;;) {
			const url = this.address(session);
			if (!url)
				throw new Error(
					"This session has no server for pictures, speech and video. The user can set one in the settings, under Media."
				);
			const place = await this.place(url);
			if (url === this.address(session)) return new MediaServer(place, signal, show);
		}
	}

	/** What the server said of a model; null when it said nothing. */
	about(session: SessionInfo, model: string): Fields | null {
		return this.models(this.address(session))[model] ?? null;
	}

	/** The list as the server gives it now, as what is loaded changes all the time: a line for each model that does the work. */
	async list(session: SessionInfo, server: MediaServer, job?: Job): Promise<string> {
		const all = Object.entries(await this.read(server, this.address(session)));
		const media = all.filter(([id, media]) => (job ? does(job, id, media) : isFields(media)));
		const shown = media.length ? media : all.filter(([, media]) => media);
		if (!shown.some(([, media]) => media)) {
			return "The server doesn't say what its models do. Its models: "
				+ `${clip((media.length ? media : all).map(([id]) => id).join(", "), LONGEST_LIST) || "none"}`;
		}
		return clip(shown.map(([id, media]) => (media ? `${id}: ${JSON.stringify(media)}` : id)).join("\n"), LONGEST_LIST);
	}
}
