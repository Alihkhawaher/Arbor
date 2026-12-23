/**
 * # Network Support for Cline
 *
 * **Do** use `import { fetch } from '@/shared/net'` instead of global `fetch`: tests replace it here
 * (`mockFetchForTesting`). It is VS Code's own global fetch, so VS Code's proxy settings and the
 * certificates it takes from the operating system apply.
 *
 * For an answer in JSON, `requestJson` throws an `HttpError` when the server refuses or can't be reached.
 *
 * **Do** remember to pass our `fetch` into your API clients:
 *
 * ```typescript
 * import OpenAI from "openai"
 * import { fetch } from "@/shared/net"
 * this.client = new OpenAI({
 *   apiKey: '...',
 *   fetch,
 * })
 * ```
 */

import { BlockList, isIP } from "node:net"
import { Agent, type Dispatcher, EnvHttpProxyAgent, fetch as undiciFetch } from "undici"

type FetchFunction = (...args: Parameters<typeof globalThis.fetch>) => ReturnType<typeof globalThis.fetch>

let mockFetch: FetchFunction | undefined

const baseFetch: typeof globalThis.fetch = globalThis.fetch

/**
 * Global fetch, replaceable in tests. Use this instead of global fetch.
 *
 * @example
 * ```typescript
 * import { fetch } from '@/shared/net'
 * const response = await fetch('https://api.example.com')
 * ```
 */
export const fetch = ((input: string | URL | Request, init?: RequestInit): Promise<Response> =>
	(mockFetch || baseFetch)(input, init)) as typeof globalThis.fetch

const NO_IDLE_TIMEOUTS = { headersTimeout: 0, bodyTimeout: 0 }
let directDispatcher: Agent | undefined
let proxiedDispatcher: EnvHttpProxyAgent | undefined

// The same hosts VS Code's proxy resolver always connects to directly.
// `EnvHttpProxyAgent` would otherwise send them through `http_proxy` whenever
// `no_proxy` is unset, which is exactly the shape of a corporate environment.
// BlockList matches IPv4-mapped IPv6 (`[::ffff:127.0.0.1]`, which the URL
// parser rewrites to `[::ffff:7f00:1]`) against the IPv4 rules.
const LOOPBACK_ADDRESSES = new BlockList()
LOOPBACK_ADDRESSES.addSubnet("127.0.0.0", 8, "ipv4")
LOOPBACK_ADDRESSES.addAddress("0.0.0.0", "ipv4")
LOOPBACK_ADDRESSES.addAddress("::1", "ipv6")

function isLoopbackHost(input: string | URL | Request): boolean {
	try {
		const host = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).hostname
			.replace(/^\[|\]$/g, "")
			.toLowerCase()
		if (host === "localhost") {
			return true
		}
		const family = isIP(host)
		return family !== 0 && LOOPBACK_ADDRESSES.check(host, family === 6 ? "ipv6" : "ipv4")
	} catch {
		return false
	}
}

/**
 * Fetch for providers that may point at a local model server, with undici's
 * idle timeouts disabled.
 *
 * undici aborts a response after `headersTimeout` / `bodyTimeout` (300s
 * each) of silence on the wire. A local model processing a large prompt
 * sends its headers at once and then nothing until the first token, often
 * for longer than that, so the request dies with `UND_ERR_BODY_TIMEOUT`
 * while the server is still generating (cline/cline#13371, #13464).
 * Cancellation stays with the request's AbortSignal, i.e. the stop button.
 *
 * This goes through undici's own fetch rather than global fetch: the VS Code
 * extension host wraps global fetch and swaps any caller-supplied dispatcher
 * for its own default-timeout Agent, so the override would be dropped. The
 * trade-off is that these requests honour `http_proxy` / `https_proxy` /
 * `no_proxy` rather than VS Code's `http.proxy` setting, except that loopback
 * always goes direct, as it does in VS Code.
 */
export const fetchWithoutIdleTimeouts: typeof globalThis.fetch = ((
	input: string | URL | Request,
	init?: RequestInit,
): Promise<Response> => {
	if (mockFetch) {
		return mockFetch(input, init)
	}
	let dispatcher: Dispatcher
	if (isLoopbackHost(input)) {
		dispatcher = directDispatcher ??= new Agent(NO_IDLE_TIMEOUTS)
	} else {
		dispatcher = proxiedDispatcher ??= new EnvHttpProxyAgent(NO_IDLE_TIMEOUTS)
	}
	return undiciFetch(
		input as Parameters<typeof undiciFetch>[0],
		{ ...init, dispatcher } as Parameters<typeof undiciFetch>[1],
	) as unknown as Promise<Response>
}) as typeof globalThis.fetch

/**
 * Mocks `fetch` for testing and calls `callback`. Then restores `fetch`. If the
 * specified callback returns a Promise, the fetch is restored when that Promise
 * is settled.
 * @param theFetch the replacement function to call to implement `fetch`.
 * @param callback `fetch` will be mocked for the duration of `callback()`.
 * @returns the result of `callback()`.
 */
export function mockFetchForTesting<T>(theFetch: FetchFunction, callback: () => T): T {
	const originalMockFetch = mockFetch
	mockFetch = theFetch
	let willResetSync = true
	try {
		const result = callback()
		if (result instanceof Promise) {
			willResetSync = false
			return result.finally(() => {
				mockFetch = originalMockFetch
			}) as typeof result
		}
		return result
	} finally {
		if (willResetSync) {
			mockFetch = originalMockFetch
		}
	}
}

/** Arbor: a request that failed. Without a `response` the server could not be reached. */
export class HttpError extends Error {
	constructor(
		message: string,
		readonly response?: { status: number; statusText: string; data: any },
		options?: ErrorOptions,
	) {
		super(message, options)
		this.name = "HttpError"
	}
}

/** Arbor: sends a request and reads its answer as JSON (as text when it is none). */
export async function requestJson(url: string, init?: RequestInit): Promise<any> {
	let response: Response
	try {
		response = await fetch(url, init)
	} catch (error) {
		throw new HttpError(error instanceof Error ? error.message : String(error), undefined, { cause: error })
	}
	const text = await response.text()
	let data: any = text
	try {
		data = JSON.parse(text)
	} catch {
		// Not JSON.
	}
	if (!response.ok) {
		const { status, statusText } = response
		throw new HttpError(`Request failed with status code ${status}`, { status, statusText, data })
	}
	return data
}
