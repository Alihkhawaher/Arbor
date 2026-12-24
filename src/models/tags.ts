import type { Out } from "./answer";

const OPEN = "<think>";
const CLOSE = "</think>";

/** Tells thinking from text where a server leaves the model's own tags in the text. */
export class Tags {
	found = false; // Its thinking came between tags.
	private state: "start" | "inside" | "after" | "off" = "start";
	private held = ""; // What may be the beginning of a tag.

	/** `opens`: the model's chat template has begun the thinking, so the answer has only its end. */
	constructor(private readonly out: Out, private readonly opens = false) {}

	/** Thinking in a field of its own: then a tag in the text is text. */
	think(piece: string) {
		if (piece && this.state === "start") this.state = "off";
		this.out.think(piece);
	}

	say(piece: string) {
		this.held += piece;
		if (this.state === "start") {
			const text = this.held.trimStart();
			if (text.startsWith(OPEN)) {
				[this.held, this.state, this.found] = [text.slice(OPEN.length), "inside", true];
			} else if (OPEN.startsWith(text)) return;
			else [this.state, this.found] = this.opens ? ["inside", true] : ["off", false];
		}
		if (this.state === "inside") {
			const end = this.held.indexOf(CLOSE);
			if (end < 0) {
				let keep = Math.min(CLOSE.length - 1, this.held.length);
				while (!CLOSE.startsWith(this.held.slice(this.held.length - keep))) keep--;
				this.out.think(this.held.slice(0, this.held.length - keep));
				this.held = this.held.slice(this.held.length - keep);
				return;
			}
			this.out.think(this.held.slice(0, end));
			[this.held, this.state] = [this.held.slice(end + CLOSE.length), "after"];
		}
		if (this.state === "after") {
			this.held = this.held.trimStart();
			if (!this.held) return;
			this.state = "off";
		}
		this.out.say(this.held);
		this.held = "";
	}

	/** Nothing follows: what was held back is said. */
	finish() {
		if (this.held.trim()) this.state === "inside" ? this.out.think(this.held) : this.out.say(this.held);
		this.held = "";
		// Without an end of it, it was the answer: the server has its own way with the thinking, and there was none.
		if (this.opens && this.state === "inside" && this.out.end !== "length" && !this.out.calls.length) {
			this.out.text.push(...this.out.thinking.splice(0));
			this.found = false;
		}
	}
}

/** An answer whose thinking came between tags, as the model wrote it. */
export const tagged = (thinking: string, text: string) => `${OPEN}${thinking}${CLOSE}\n\n${text}`;
