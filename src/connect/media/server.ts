/**
 * A server that makes and hears things, by OpenAI's endpoints. It is asked for a stream first, as that shows how far it is and no
 * gateway in between takes a long silence for a dead connection; one that refuses the fields for it is asked again without them.
 */

import { setTimeout as pause } from "node:timers/promises";
import { eventsOf, NetError, nearby, type Reply, request } from "../../net";
import { type Fields, hider, isFields, textOf } from "../util";
import { kindOf, plainType, typeOf } from "./kinds";

export interface Medium { type: string; bytes: Uint8Array; name: string }

/** An address with `/v1` or what stands in its place, and a key or "", with the reason when there would be one. */
export interface Place { url: string; key: string; why?: string }

const PATIENCE = 35 * 60_000; // Of silence: a model may have to load first, and a video takes long.
const LIST_PATIENCE = 20_000;
const VIDEO_TIME = 30 * 60_000;
const MOST = 500_000_000;

export class Refused extends Error {
	/** `field`: the one of the request that the server names as wrong. */
	constructor(message: string, readonly status = 0, readonly field = "") {
		super(message);
	}
}

export class MediaServer {
	/** The model that did the last work, when the server says it. */
	used = "";
	private readonly hide: (text: string) => string;
	private said = "";

	constructor(
		private readonly place: Place, private readonly signal: AbortSignal,
		private readonly show: (text: string) => void = () => {},
	) {
		this.hide = hider([place.key]);
	}

	/** Every model of its list, with what the server says that it can do, or null. */
	async models(): Promise<Record<string, Fields | null>> {
		const { data } = await this.json(await this.send("models", undefined, "GET", LIST_PATIENCE));
		const rows = Array.isArray(data) ? data.filter(isFields) : [];
		return Object.fromEntries(
			rows.filter(({ id }) => textOf(id)).map(({ id, media }) => [textOf(id), isFields(media) ? media : null])
		);
	}

	/** New pictures, or changed ones when there are `files`. */
	async pictures(body: Fields, files?: [field: string, file: Medium][]): Promise<Medium[]> {
		const reply = await this.begin(
			files ? "images/edits" : "images/generations", body, { stream: true, partial_images: 0 }, files,
		);
		let rows: Fields[] = [];
		if (isStream(reply)) {
			for await (const [type, data] of this.events(reply, "Picture")) if (type.endsWith(".completed")) rows.push(data);
		} else {
			const { data } = await this.json(reply);
			rows = Array.isArray(data) ? data.filter(isFields) : [];
		}
		const made: Medium[] = [];
		for (const row of rows) {
			const bytes = Buffer.from(textOf(row.b64_json).replace(/^data:[^,]*,/, ""), "base64");
			if (bytes.length) made.push(medium(bytes, "", "image/png"));
			else if (textOf(row.url)) made.push(await this.fetch(textOf(row.url)));
		}
		if (!made.length) throw new Refused("The media server answered without a picture.");
		return made;
	}

	async speech(body: Fields): Promise<Medium> {
		const reply = await this.begin("audio/speech", body, { stream_format: "sse" });
		const told = isStream(reply) ? "" : reply.headers["content-type"];
		const parts: Uint8Array[] = [];
		if (told === "") {
			for await (const [type, data] of this.events(reply, "Speech")) {
				if (type === "speech.audio.delta") parts.push(Buffer.from(textOf(data.audio) || textOf(data.delta), "base64"));
				if (type === "speech.audio.done") break;
			}
		} else parts.push(await reply.all(MOST));
		const bytes = Buffer.concat(parts);
		if (!bytes.length) throw new Refused("The media server answered without a sound.");
		const { response_format: format } = body;
		return medium(bytes, told, format === "mp3" ? "audio/mpeg" : `audio/${format}`);
	}

	async transcript(body: Fields, file: Medium): Promise<string> {
		const reply = await this.begin(
			"audio/transcriptions", { ...body, response_format: "json" }, { stream: true }, [["file", file]],
		);
		if (!isStream(reply)) return textOf((await this.json(reply)).text).trim();
		let heard = "";
		for await (const [type, data] of this.events(reply, "Transcript")) {
			if (type === "transcript.text.delta") {
				heard += textOf(data.delta);
				this.show(textOf(data.delta));
			}
			if (type === "transcript.text.done") {
				heard = textOf(data.text) || heard;
				break;
			}
		}
		return heard.trim();
	}

	/** Asks for a video, follows the work, and takes it away from the server at the end, also after a stop. */
	async video(body: Fields): Promise<Medium> {
		const first = await this.json(await this.send("videos", body));
		const id = textOf(first.id);
		if (!id) throw new Refused("The media server gave the video no id.");
		const page = `videos/${encodeURIComponent(id)}`;
		try {
			const job = await this.follow(page, first);
			if (job.status !== "completed")
				throw new Refused(this.hide(`The video failed: ${wordsOf(job.error) || textOf(job.status) || "no reason given"}`));
			const reply = await this.send(`${page}/content?variant=video`, undefined, "GET");
			const bytes = await reply.all(MOST);
			if (!bytes.length) throw new Refused("The media server gave an empty video.");
			return medium(bytes, reply.headers["content-type"], "video/mp4");
		} finally {
			// A server that can't do this forgets it in time.
			void request(`${this.place.url}/${page}`, { method: "DELETE", headers: this.headers(), silence: LIST_PATIENCE })
				.then((reply) => reply.all(), () => {}).catch(() => {});
		}
	}

	/** By the server's own events where it has them, else by asking again and again. */
	private async follow(page: string, first: Fields): Promise<Fields> {
		const isOver = ({ status }: Fields) => ["completed", "failed", "cancelled", "canceled", "expired"].includes(textOf(status));
		const end = Date.now() + VIDEO_TIME;
		let job = first;
		this.tell("Video", job);
		try {
			const reply = isOver(job) ? null : await this.send(`${page}/events`, undefined, "GET");
			if (reply && isStream(reply)) {
				for await (const [, data] of this.events(reply, "Video")) {
					const now = [data, data.video, data.data].find((one): one is Fields => isFields(one) && !!textOf(one.status));
					if (now) job = now;
					if (isOver(job)) break;
				}
			} else await reply?.all().catch(() => {});
		} catch (error) {
			// Without events, or when they broke off, asking goes on. What the server said of the video itself is its end.
			if (this.signal.aborted || (error instanceof Refused && !error.status && error.field === "event")) throw error;
		}
		while (!isOver(job)) {
			if (Date.now() > end)
				throw new Refused(`The video wasn't done after ${VIDEO_TIME / 60_000} minutes, so it was given up.`);
			const { expected_seconds: left } = job;
			const seconds = typeof left === "number" ? Math.min(30, Math.max(2, left / 4)) : 5;
			await pause(seconds * 1000, null, { signal: this.signal });
			job = await this.json(await this.send(page, undefined, "GET"));
			this.tell("Video", job);
		}
		return job;
	}

	private async begin(page: string, body: Fields, stream: Fields, files?: [string, Medium][]): Promise<Reply> {
		const make = (fields: Fields) => {
			if (!files) return fields;
			const form = new FormData();
			for (const [name, value] of Object.entries(fields)) form.append(name, String(value));
			for (const [name, { bytes, type, name: file }] of files)
				form.append(name, new Blob([new Uint8Array(bytes)], { type }), file);
			return form;
		};
		try {
			return await this.send(page, make({ ...body, ...stream }));
		} catch (error) {
			const isAboutIt = (error: Refused) => Object.keys(stream).some(
				(name) => (error.field ? error.field === name : error.message.includes(name))
			);
			if (error instanceof Refused && [400, 422].includes(error.status) && isAboutIt(error))
				return this.send(page, make(body));
			throw error;
		}
	}

	private headers(): Record<string, string> {
		return this.place.key ? { authorization: `Bearer ${this.place.key}` } : {};
	}

	private async send(page: string, body?: Fields | FormData, method = "POST", silence = PATIENCE): Promise<Reply> {
		const { url, key } = this.place;
		if (key && !url.startsWith("https:") && !nearby(url)) {
			throw new Refused(`The key isn't sent to ${new URL(url).host} without https, as others could read it on the way.`);
		}
		const headers = this.headers();
		let bytes: string | Uint8Array | undefined;
		if (body instanceof FormData) {
			const whole = new Response(body);
			headers["content-type"] = whole.headers.get("content-type") ?? "";
			bytes = new Uint8Array(await whole.arrayBuffer());
		} else if (body) {
			headers["content-type"] = "application/json";
			bytes = JSON.stringify(body);
		}
		try {
			const reply = await request(`${url}/${page}`, { method, headers, body: bytes, signal: this.signal, silence });
			this.used = reply.headers["x-media-model"] || this.used;
			return reply;
		} catch (error) {
			throw error instanceof NetError && error.kind === "refused" ? this.refusal(error) : error;
		}
	}

	/** The server's own words. */
	private refusal({ status, headers, body }: NetError): Refused {
		let [words, field] = [body.trim().slice(0, 1000), ""];
		try {
			const read = JSON.parse(body);
			words = wordsOf(read.error) || wordsOf(read) || words;
			field = textOf(read.error?.param);
		} catch {
			// Then as it came.
		}
		const why = [401, 403].includes(status) && this.place.why ? ` ${this.place.why}` : "";
		const wait = headers["retry-after"] ? ` Try again after ${headers["retry-after"]} s.` : "";
		return new Refused(
			this.hide(
				"The media server refused this "
					+ `(${status}${field && `, field ${field}`}): ${words || "no reason given"}${wait}${why}`
			),
			status, field,
		);
	}

	private async *events(reply: Reply, what: string): AsyncGenerator<[type: string, data: Fields]> {
		for await (const { event, data } of eventsOf(reply.bytes)) {
			let read: unknown;
			try {
				read = JSON.parse(data);
			} catch {
				continue; // "[DONE]", for one.
			}
			if (!isFields(read)) continue;
			const type = event || textOf(read.type);
			if (type === "error")
				throw new Refused(
					this.hide(`The media server failed: ${wordsOf(read.error) || wordsOf(read) || "no reason given"}`), 0, "event",
				);
			this.tell(what, read);
			yield [type, read];
		}
	}

	/** Shows how far it is, a line whenever that is something new. */
	private tell(what: string, { phase, step, steps, percent, progress, expected_seconds: left, status }: Fields): void {
		const done = [
			percent, progress, typeof step === "number" && typeof steps === "number" ? (100 * step) / steps : null,
		].find((one) => typeof one === "number");
		const stage = textOf(phase) || (what === "Video" ? textOf(status) : "");
		if (!stage && done === undefined) return;
		const now = `${stage} ${done === undefined ? "" : Math.floor((done as number) / 10)}`;
		if (now === this.said) return;
		this.said = now;
		const parts = [
			stage, done !== undefined && `${Math.round(done as number)}%`,
			typeof left === "number" && `about ${Math.max(1, Math.round(left))} s left`,
		];
		this.show(`${what}: ${parts.filter(Boolean).join(", ")}\n`);
	}

	private async json(reply: Reply): Promise<Fields> {
		const text = await reply.text(MOST);
		try {
			const read: unknown = JSON.parse(text);
			if (isFields(read)) return read;
		} catch {
			// Said below.
		}
		throw new Refused(this.hide(`The media server's answer isn't what was asked for: ${text.slice(0, 200)}`));
	}

	/** What the server gave the address of. Its key goes only to itself. */
	private async fetch(url: string): Promise<Medium> {
		const [, type, data] = /^data:([^;,]*)[^,]*;base64,(.*)$/s.exec(url) ?? [];
		if (data) return medium(Buffer.from(data, "base64"), type, "image/png");
		const isOwn = URL.canParse(url) && new URL(url).origin === new URL(this.place.url).origin;
		const reply = await request(url, { headers: isOwn ? this.headers() : {}, signal: this.signal });
		return medium(await reply.all(MOST), reply.headers["content-type"], "image/png");
	}
}

const isStream = ({ headers }: Reply) => (headers["content-type"] ?? "").includes("text/event-stream");

const wordsOf = (error: unknown): string => (
	isFields(error) ? textOf(error.message) || textOf(error.detail) : textOf(error)
).trim();

/** The bytes' own word first, then the server's, then what was asked for. */
function medium(bytes: Uint8Array, told: string | undefined, asked: string): Medium {
	const said = plainType((told ?? "").split(";")[0].trim().toLowerCase());
	return { bytes, name: "", type: typeOf(bytes) || (/^(image|audio|video)$/.test(kindOf(said)) ? said : asked) };
}
