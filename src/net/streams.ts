/** Lines and server-sent events out of bytes that were cut anywhere: inside a letter, or between CR and LF. */

import { NetError } from "./error";

/** The longest line or event that is waited for: a server that never ends one would fill the memory. */
const LONGEST = 64_000_000;

type Bytes = AsyncIterable<Uint8Array>;

/** Every line that isn't empty, without its end, as soon as it is whole: for JSON lines. */
export async function* linesOf(bytes: Bytes): AsyncGenerator<string> {
	for await (const line of every(bytes)) if (line) yield line;
}

export interface ServerEvent {
	event: string; // Empty when the server names none.
	data: string;
	id: string; // The last one the server gave, which a client sends back as `Last-Event-ID`.
}

/** Each event at its last byte; also the last one of a server that ends without the empty line after it. */
export async function* eventsOf(bytes: Bytes): AsyncGenerator<ServerEvent> {
	let [event, id, size] = ["", "", 0];
	let data: string[] = [];
	const whole = (): ServerEvent => {
		const made = { event, data: data.join("\n"), id };
		[event, data, size] = ["", [], 0];
		return made;
	};
	for await (const line of every(bytes)) {
		if (!line) {
			if (data.length) yield whole();
			event = "";
			continue;
		}
		const colon = line.indexOf(":");
		const field = colon < 0 ? line : line.slice(0, colon);
		const value = colon < 0 ? "" : line.slice(line[colon + 1] === " " ? colon + 2 : colon + 1);
		if (field === "event") event = value;
		else if (field === "id") id = value;
		else if (field === "data") {
			data.push(value);
			size += value.length;
			if (size > LONGEST) throw endless();
		}
	}
	if (data.length) yield whole();
}

async function* every(bytes: Bytes): AsyncGenerator<string> {
	const decoder = new TextDecoder();
	let begun: string[] = []; // The pieces of a line that hasn't ended. They are joined once, as a line can be megabytes long.
	let size = 0;
	let afterReturn = false;
	for await (const chunk of bytes) {
		const text = decoder.decode(chunk, { stream: true });
		if (!text) continue;
		let from = afterReturn && text[0] === "\n" ? 1 : 0;
		afterReturn = text.endsWith("\r");
		const ends = /\r\n|\n|\r/g;
		ends.lastIndex = from;
		for (let end = ends.exec(text); end; end = ends.exec(text)) {
			begun.push(text.slice(from, end.index));
			yield begun.join("");
			[begun, size, from] = [[], 0, ends.lastIndex];
		}
		begun.push(text.slice(from));
		size += text.length - from;
		if (size > LONGEST) throw endless();
	}
	const last = begun.join("") + decoder.decode();
	if (last) yield last;
}

const endless = () => new NetError("broken", "The server sent a line or an event that doesn't end.");
