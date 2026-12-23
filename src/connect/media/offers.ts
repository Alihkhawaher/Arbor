/**
 * Which server makes and hears things for a session, and what its models can do: the session's own server when it lists such
 * models, else the media server in the settings. No model is ever chosen here: the chat's model reads the list and names one.
 */

import type { Host, Provider, SessionInfo } from "../../api";
import { nearby } from "../../net";
import { clip, type Fields, isFields, JsonFile, textOf } from "../util";
import type { VaultStore } from "../vault/store";
import { MediaServer, type Place, Refused } from "./server";

export const SERVER = "media.server";
const KEY = "media/key"; // In the vault, for that server.
const FRESH = 5 * 60_000;
const REST = 60_000; // A server that didn't answer is left alone for so long,
const LONG_REST = 60 * 60_000; // and one that has no such list, or not for this key, for longer.
const LONGEST_LIST = 45_000;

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
	private readonly resting = new Map<string, number>();
	private readonly leaving = new AbortController();
	private host: Host | null = null;

	constructor(file: string, private readonly vault: VaultStore) {
		this.kept = new JsonFile(file);
	}

	/** Asks every server that could have some, so that the first chat has their tools. */
	start(host: Host): void {
		this.host = host;
		for (const provider of host.providers()) this.look(this.ofProvider(provider));
		this.look(this.ofSettings());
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

	/** The address of the server for a session: the first of both that has something to offer. */
	private address(session: SessionInfo): string {
		const own = this.host?.providers().find(({ id }) => id === session.model?.provider);
		const both = [own ? this.ofProvider(own) : "", this.ofSettings()].filter(Boolean);
		return both.find((url) => Object.keys(this.models(url)).length) ?? both.at(-1) ?? "";
	}

	/** What there is a model for, as far as is known now. What is old is asked for again meanwhile. */
	jobs(session: SessionInfo): Job[] {
		const own = this.host?.providers().find(({ id }) => id === session.model?.provider);
		if (own) this.look(this.ofProvider(own));
		this.look(this.ofSettings());
		const models = Object.entries(this.models(this.address(session)));
		return (Object.keys(KINDS) as Job[]).filter((job) => models.some(([id, media]) => does(job, id, media)));
	}

	/** Asks for the list behind everybody's back when it is old. */
	private look(url: string): void {
		const { [url]: known } = this.kept.read() as Record<string, Known>;
		if (!url || Date.now() < (this.resting.get(url) ?? (known?.at ?? 0) + FRESH)) return;
		this.resting.set(url, Date.now() + REST); // Nobody else asks until then.
		void this.place(url).then(
			(place) => this.read(new MediaServer(place, this.leaving.signal), url)
		).catch((error: unknown) => {
			if (error instanceof Refused && error.status < 500) this.resting.set(url, Date.now() + LONG_REST);
		});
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

	private async place(url: string): Promise<Place> {
		if (url === this.ofSettings()) return { url, key: (await this.vault.get(KEY, "media")) ?? "" };
		const own = this.host?.providers().find((provider) => this.ofProvider(provider) === url);
		return { url, key: (own && (await this.host?.server(own.id))?.secrets.key) ?? "" };
	}

	/** The server for one call. */
	async server(session: SessionInfo, signal: AbortSignal, show: (text: string) => void): Promise<MediaServer> {
		const url = this.address(session);
		if (!url)
			throw new Error(
				"This session has no server for pictures, speech and video. The user can set one in the settings, under Media."
			);
		return new MediaServer(await this.place(url), signal, show);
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
