/** Amazon Bedrock: the frames its streams come in, and the signature of a request without a key of Bedrock's own. */

import { createHash, createHmac } from "node:crypto";
import { NetError } from "../net";
import { type Json, parse, str } from "./common";
import type { Target } from "./target";

export const FRAMES = "application/vnd.amazon.eventstream";
const LARGEST = 24 << 20; // Amazon's own limit.

/**
 * The data of each event. A frame is its length, that of its headers, a checksum, the headers, the payload and a checksum. The
 * checksums aren't looked at: TLS has done more already.
 */
export async function* framesOf(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
	let held: Buffer = Buffer.alloc(0);
	for await (const chunk of bytes) {
		held = held.length ? Buffer.concat([held, chunk]) : Buffer.from(chunk);
		while (held.length >= 12) {
			const [size, headers] = [held.readUInt32BE(0), held.readUInt32BE(4)];
			if (size > LARGEST || size < headers + 16) throw new NetError("broken", "A piece of Amazon's answer can't be read.");
			if (held.length < size) break;
			yield eventOf(headersOf(held.subarray(12, 12 + headers)), held.toString("utf8", 12 + headers, size - 4));
			held = held.subarray(size);
		}
	}
	if (held.length) throw new NetError("broken", "Amazon's answer broke off in the middle of a piece.");
}

/** The model's own event is in it as base64; an error gets the form that others have. */
function eventOf(headers: Record<string, string>, payload: string): string {
	const said = parse(payload);
	const type = headers[":exception-type"] ?? headers[":error-code"];
	if (type) return JSON.stringify({ error: { type, message: str(said?.message) || headers[":error-message"] } });
	return typeof said?.bytes === "string" ? Buffer.from(said.bytes, "base64").toString() : "";
}

/** Those that are text; the others only by their length. */
function headersOf(from: Buffer): Record<string, string> {
	const made: Record<string, string> = {};
	for (let at = 0; at < from.length; ) {
		const name = from.toString("utf8", at + 1, at + 1 + from[at]);
		at += 1 + from[at];
		const kind = from[at++];
		const isLong = kind === 6 || kind === 7;
		const size = isLong ? from.readUInt16BE(at) : [0, 0, 1, 2, 4, 8, 0, 0, 8, 16][kind];
		if (isLong) at += 2;
		if (kind === 7) made[name] = from.toString("utf8", at, at + size);
		at += size;
	}
	return made;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const hmac = (key: string | Buffer, text: string) => createHmac("sha256", key).update(text).digest();

/** The headers that sign a request with an access key of AWS (Signature Version 4). */
export function sign(at: Pick<Target, "field">, method: string, address: string, body: string,
	now = new Date(), service = "bedrock"): Json {
	const url = new URL(address);
	const time = now.toISOString().replace(/[-:]|\.\d+/g, "");
	const token = at.field("token");
	const headers: Record<string, string> = {
		host: url.host, "x-amz-date": time, ...(token ? { "x-amz-security-token": token } : {}),
	};
	const names = Object.keys(headers).join(";"); // In the order of the alphabet, as they must be.
	const strict = (text: string) => encodeURIComponent(text)
		.replace(/[!'()*]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`);
	const asked = [
		method, url.pathname.split("/").map(strict).join("/"),
		[...url.searchParams].map(([name, value]) => `${strict(name)}=${strict(value)}`).sort().join("&"),
		...Object.entries(headers).map(([name, value]) => `${name}:${value}`), "", names, sha256(body),
	].join("\n");
	const scope = [time.slice(0, 8), at.field("region"), service, "aws4_request"];
	const key = scope.reduce<string | Buffer>(hmac, `AWS4${at.field("secretKey")}`);
	const signature = hmac(key, ["AWS4-HMAC-SHA256", time, scope.join("/"), sha256(asked)].join("\n")).toString("hex");
	const { host: _, ...sent } = headers;
	const parts = [`Credential=${at.field("accessKey")}/${scope.join("/")}`, `SignedHeaders=${names}`, `Signature=${signature}`];
	return { ...sent, authorization: `AWS4-HMAC-SHA256 ${parts.join(", ")}` };
}
