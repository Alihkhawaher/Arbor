/** What every format does with an answer: hands each piece on, keeps the whole, and counts and measures. */

import { randomUUID } from "node:crypto";
import type { Live, ModelAnswer, ModelInfo, Piece, Usage } from "../api";

export type End = ModelAnswer["end"];

const WINDOW = 3_000; // A live speed looks back so far, in ms.
/** In a shorter time, or with fewer tokens, a measured speed says nothing. */
const SHORTEST = 200;
const FEWEST = 20;

/** The server's own numbers; 0 where it said none. */
export interface Said {
	prompt: number; cached: number; written: number;
	stored: number; // Tokens put into the cache at a higher price.
	hidden: number; // Tokens of thinking, for servers that don't show it.
	readSpeed: number; writeSpeed: number; drafted: number; draftsKept: number;
}

export class Out {
	readonly text: string[] = [];
	readonly thinking: string[] = [];
	readonly calls: { id: string; name: string; args: string[] }[] = [];
	length = 0; // Of the text so far.
	end: End | null = null; // The reason the server gave for its end.
	calling = false; // A call was begun, be it without a name yet.
	begun = false; // A piece of the answer itself was given.
	cost: number | null = null;
	readonly said: Said = {
		prompt: 0, cached: 0, written: 0, stored: 0, hidden: 0, readSpeed: 0, writeSpeed: 0, drafted: 0, draftsKept: 0,
	};

	private readonly at = Date.now();
	private readonly start = performance.now();
	private first = 0;
	private last = 0;
	private thought = false;
	private size = 0; // Characters so far: tokens are guessed from them until the server counts.
	private recent: { at: number; written: number }[] = [];
	private live: Live = { phase: "waiting", read: 0, toRead: 0, cached: 0, written: 0, speed: 0, time: 0 };

	constructor(private readonly give: (piece: Piece) => void) {
		this.tell({});
	}

	/** Takes over the numbers that are more than 0: some servers send each only once, and 0 before or after. */
	count(said: Partial<Said>) {
		for (const [name, value] of Object.entries(said)) if (value > 0) this.said[name as keyof Said] = value;
	}

	/** The server reads the prompt; what the cache gave counts as read. */
	reading(read: number, toRead: number, cached: number, speed = 0) {
		this.tell({ phase: "reading", read, toRead, cached, speed });
	}

	say(text: string) {
		if (!text) return;
		this.text.push(text);
		this.length += text.length;
		this.piece("writing", text.length, { type: "text", text });
	}

	think(text: string) {
		if (!text) return;
		this.thinking.push(text);
		this.thought = true;
		this.piece("thinking", text.length, { type: "thinking", text });
	}

	/** What was given as thinking was the answer: it goes out again as text, and isn't counted twice. */
	saidAll() {
		const text = this.thinking.splice(0).join("");
		if (!text) return;
		this.text.push(text);
		this.length += text.length;
		this.give({ type: "text", text });
	}

	/** It thinks, though it doesn't show what. */
	thinks() {
		this.thought = true;
		this.piece("thinking", 0);
	}

	/** Begins a call and gives its place. One without an id, or with one that was there before, gets one made here. */
	call(id: string, name: string): number {
		if (!id || this.calls.some((call) => call.id === id)) id = `call_${randomUUID().replaceAll("-", "").slice(0, 24)}`;
		this.calling = true;
		this.calls.push({ id, name, args: [] });
		this.piece("writing", name.length, { type: "call", id, name });
		return this.calls.length - 1;
	}

	args(place: number, text: string) {
		if (!text) return;
		const call = this.calls[place];
		call.args.push(text);
		this.piece("writing", text.length, { type: "args", id: call.id, text });
	}

	private piece(phase: "thinking" | "writing", size: number, piece?: Piece) {
		const now = performance.now();
		this.first ||= now;
		this.last = now;
		this.size += size;
		if (piece) {
			this.begun = true;
			this.give(piece);
		}
		const written = this.said.written || Math.ceil(this.size / 4);
		this.recent.push({ at: now, written });
		while (now - this.recent[0].at > WINDOW) this.recent.shift();
		const [oldest] = this.recent;
		let speed = this.live.phase === phase ? this.live.speed : 0; // What is shown stays while the time is too short to say.
		if (now - oldest.at >= SHORTEST) speed = Math.max(0, written - oldest.written) / ((now - oldest.at) / 1000);
		this.tell({ phase, written, speed, read: this.live.toRead });
	}

	private tell(news: Partial<Live>) {
		this.live = { ...this.live, ...news, time: Math.round(performance.now() - this.start) };
		this.give({ type: "live", live: this.live });
	}

	/** The numbers, whole or as far as they came. */
	usage(provider: string, model: ModelInfo): Usage {
		const { said, live, start } = this;
		const now = performance.now();
		const first = this.first || now;
		const prompt = said.prompt || live.toRead;
		const cached = said.cached || live.cached;
		// Hidden thinking came before the first piece: that time was neither all reading, nor were those tokens written after it.
		const hidden = this.thought ? 0 : Math.min(said.hidden, said.written);
		const readSpeed = said.readSpeed || (hidden ? 0 : speedOf(prompt - cached, first - start));
		const writeSpeed = said.writeSpeed || speedOf(said.written - hidden - 1, this.last - first);
		return {
			model: { provider, model: model.id }, at: this.at, prompt, cached, written: said.written, readSpeed, writeSpeed,
			measured: !said.readSpeed && !said.writeSpeed && readSpeed + writeSpeed > 0,
			firstPiece: Math.round(first - start), time: Math.round(now - start),
			drafted: said.drafted, draftsKept: said.draftsKept,
			cost: this.cost ?? costOf({ ...said, prompt, cached }, model.price),
		};
	}

	whole(provider: string, model: ModelInfo, sealed: ModelAnswer["sealed"]): ModelAnswer {
		const calls = this.calls.map(({ id, name, args }) => ({ id, name, args: args.join("") }));
		// Many say "stop" though they call, and some the other way round.
		let end = this.end ?? "done";
		if (end === "done" || end === "calls") end = calls.length ? "calls" : "done";
		return {
			text: this.text.join(""), thinking: this.thinking.join(""), calls, sealed, end, usage: this.usage(provider, model),
		};
	}
}

const speedOf = (tokens: number, ms: number) => (tokens < FEWEST || ms < SHORTEST ? 0 : (tokens * 1000) / ms);

/** Anthropic, and OpenAI since GPT-5.6, take a quarter more for what they put into their cache. */
function costOf(said: Said, price: ModelInfo["price"]): number | null {
	if (!price || !said.prompt) return null;
	const fresh = Math.max(0, said.prompt - said.cached) + said.stored * 0.25;
	return (fresh * price.prompt + said.cached * price.cached + said.written * price.written) / 1e6;
}
