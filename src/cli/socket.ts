/** The server's side of a WebSocket (RFC 6455), as Node has none: texts both ways, nothing else. */

import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

/** A page may send a pasted picture or video in one message. */
const LONGEST = 128 * 1024 * 1024;
/** A page that takes nothing any more is let go: it connects again and catches up. */
const MOST_WAITING = 64 * 1024 * 1024;
const PING = 30_000;

const TEXT = 1;
const CLOSE = 8;
const PING_FRAME = 9;
const PONG = 10;

export class Socket {
	text: (text: string) => void = () => {};
	gone: () => void = () => {};
	#chunks: Buffer[] = [];
	#size = 0;
	/** The frame whose content is awaited. */
	#frame: { last: boolean; kind: number; length: number; mask: Buffer } | null = null;
	#parts: Buffer[] = [];
	#long = 0;
	#over = false;
	#alive = true;
	#timer = setInterval(() => {
		if (!this.#alive) return void this.stream.destroy();
		this.#alive = false;
		this.#send(PING_FRAME, Buffer.alloc(0));
	}, PING).unref();

	private constructor(private readonly stream: Duplex) {
		stream.on("data", (chunk: Buffer) => this.#read(chunk));
		stream.on("error", () => stream.destroy());
		stream.on("end", () => stream.end());
		stream.on("close", () => {
			clearInterval(this.#timer);
			this.#over = true;
			this.gone();
		});
	}

	/** Answers a request for a WebSocket. Whether it may come in at all has been looked at before. */
	static accept(request: IncomingMessage, stream: Duplex, head: Buffer): Socket | null {
		const { "sec-websocket-key": key = "", "sec-websocket-version": version, upgrade = "" } = request.headers;
		if (request.method !== "GET" || upgrade.toLowerCase() !== "websocket" || version !== "13" || !/^[\w+/]{22}==$/.test(key)) {
			stream.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\nSec-WebSocket-Version: 13\r\n\r\n");
			return null;
		}
		const answer = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
		stream.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${answer}\r\n\r\n`);
		const socket = new Socket(stream);
		// After whoever asked has set `text`.
		if (head.length) queueMicrotask(() => socket.#read(head));
		return socket;
	}

	send(text: string): void {
		if (this.#over) return;
		this.#send(TEXT, Buffer.from(text));
		if (this.stream.writableLength > MOST_WAITING) this.stream.destroy();
	}

	close(code = 1000): void {
		if (this.#over) return;
		const why = Buffer.alloc(2);
		why.writeUInt16BE(code);
		this.#send(CLOSE, why);
		this.#over = true;
		this.stream.end();
		// The other side has a moment to say goodbye as well.
		setTimeout(() => this.stream.destroy(), 1000).unref();
	}

	#send(kind: number, content: Buffer): void {
		if (this.#over || this.stream.destroyed) return;
		const { length } = content;
		const head = Buffer.alloc(length < 126 ? 2 : length < 65_536 ? 4 : 10);
		head[0] = 0x80 | kind;
		head[1] = length < 126 ? length : length < 65_536 ? 126 : 127;
		if (head.length === 4) head.writeUInt16BE(length, 2);
		else if (head.length === 10) head.writeBigUInt64BE(BigInt(length), 2);
		this.stream.cork();
		this.stream.write(head);
		this.stream.write(content);
		this.stream.uncork();
	}

	/** The next bytes, when so many are there. */
	#take(length: number): Buffer | null {
		if (this.#size < length) return null;
		const all = this.#chunks.length === 1 ? this.#chunks[0] : Buffer.concat(this.#chunks);
		this.#chunks = all.length > length ? [all.subarray(length)] : [];
		this.#size -= length;
		return all.subarray(0, length);
	}

	#read(chunk: Buffer): void {
		this.#chunks.push(chunk);
		this.#size += chunk.length;
		while (!this.#over) {
			if (!this.#frame && !this.#head()) return;
			const frame = this.#frame;
			if (!frame) return;
			const masked = this.#take(frame.length);
			if (!masked) return;
			this.#frame = null;
			const content = Buffer.allocUnsafe(masked.length);
			for (let at = 0; at < masked.length; at++) content[at] = masked[at] ^ frame.mask[at & 3];
			this.#came(frame.kind, frame.last, content);
		}
	}

	/** Reads the beginning of a frame: false when not all of it is there. */
	#head(): boolean {
		const first = this.#take(2);
		if (!first) return false;
		const short = first[1] & 127;
		const more = short === 126 ? 2 : short === 127 ? 8 : 0;
		const rest = this.#take(more + 4);
		if (!rest) {
			this.#chunks.unshift(first);
			this.#size += 2;
			return false;
		}
		const length = more === 2 ? rest.readUInt16BE() : more === 8 ? Number(rest.readBigUInt64BE()) : short;
		const kind = first[0] & 15;
		const last = first[0] > 127;
		const control = kind >= 8;
		const known = control ? kind <= PONG && last && length < 126 : kind === (this.#parts.length ? 0 : TEXT);
		// A browser always masks what it sends, and never sets the bits for extensions that nobody agreed on.
		if (first[1] < 128 || first[0] & 0x70 || !known) this.close(kind === 2 ? 1003 : 1002);
		else if (!control && this.#long + length > LONGEST) this.close(1009);
		else this.#frame = { last, kind, length, mask: rest.subarray(more) };
		return true;
	}

	#came(kind: number, last: boolean, content: Buffer): void {
		this.#alive = true;
		if (kind === CLOSE) return this.close();
		if (kind === PING_FRAME) return this.#send(PONG, content);
		if (kind === PONG) return;
		this.#parts.push(content);
		this.#long += content.length;
		if (!last) return;
		const whole = this.#parts.length === 1 ? content : Buffer.concat(this.#parts);
		this.#parts = [];
		this.#long = 0;
		let text: string;
		try {
			text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(whole);
		} catch {
			return this.close(1007);
		}
		this.text(text);
	}
}
