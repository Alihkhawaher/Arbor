/** HTTP and streams over Node's own `fetch`, for every part that talks to a server. */

export interface Request {
	url: string;
	method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	headers?: Record<string, string>;
	body?: string | Uint8Array;
	signal: AbortSignal;
}

export interface Response {
	status: number;
	headers: Headers;
	/** As it arrives. */
	body: AsyncIterable<Uint8Array>;
	text(): Promise<string>;
}

/** One of the events of a `text/event-stream`. */
export type ServerEvent = { event: string; data: string; id: string };

/** Fails only when there is no answer; a status of 400 and up is one. */
export function send(_request: Request): Promise<Response> {
	throw new Error("src/net is not written yet.");
}

/** Each event as soon as it is whole. */
export function events(_body: AsyncIterable<Uint8Array>): AsyncIterable<ServerEvent> {
	throw new Error("src/net is not written yet.");
}
