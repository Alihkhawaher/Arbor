export type NetFail =
	| "stopped" // By the `AbortSignal`.
	| "unreached" // Nobody answered there: worth another try.
	| "broken" // The connection broke or went silent before the answer was whole: worth another try.
	| "refused" // The server answered with a status of 400 or more: `status`, `headers`, `body`.
	| "address"; // No web address, a certificate that isn't right, a redirect that isn't followed: another try is no use.

/** `message` is for the user. Neither it nor `body` holds what was sent in a header, nor more of the address than its server. */
export class NetError extends Error {
	constructor(
		readonly kind: NetFail, message: string,
		readonly status = 0, readonly headers: Record<string, string> = {}, readonly body = "",
	) {
		super(message);
		this.name = "NetError";
	}
}

/** A certificate's faults have many codes: OpenSSL's names, and Node's own. */
const CERTIFICATE = /CERT|SIGNATURE|^ERR_(TLS|SSL)|^CRL_/;

/** From what Node throws. `host` is the server's name, `answered` says that its answer had begun. */
export function netError(error: unknown, host: string, answered: boolean): NetError {
	if (error instanceof NetError) return error;
	const { code = "", message = "" } = error as { code?: string; message?: string };
	// What OpenSSL says when the other side answers in plain words, by the version of Node.
	if (/wrong.version.number|packet.length.too.long|http.request/i.test(`${code} ${message}`)) {
		return new NetError("address", `${host} doesn't answer with https. It seems to speak plain http: try http:// in its address.`);
	}
	if (code === "EPROTO") return new NetError("address",
		`${host} and Arbor find no common way of https (${message.trim().slice(0, 200)}).`);
	if (CERTIFICATE.test(code)) return new NetError("address", `The certificate of ${host} isn't right (${code}).`);
	if (answered) return new NetError("broken", `${host} broke off before its answer was whole.`);
	const why: Record<string, string> = {
		ECONNREFUSED: `Nothing answers at ${host}. Is the server running, and is the address right?`,
		ENOTFOUND: `There is no server named ${host}, or this computer is offline.`,
		EAI_AGAIN: `The name ${host} can't be looked up. Is this computer online?`,
		ECONNRESET: `${host} closed the connection without an answer.`,
	};
	return new NetError("unreached", why[code] ?? `${host} can't be reached (${code || message}).`);
}
