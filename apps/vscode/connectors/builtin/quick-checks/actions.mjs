// Arbor's example connector: two read-only actions that need no account.
const DEFAULT_TIMEOUT_MS = 10_000

export const actions = [
	{
		name: "time_now",
		description: "The date and time now, in a time zone (an IANA name such as Europe/Paris; default: this computer's).",
		kind: "read",
		input: {
			type: "object",
			properties: { timezone: { type: "string", description: "IANA time zone, e.g. Asia/Tokyo" } },
		},
		guide: {
			when: "You need the real date or time, or a place's time. Don't guess either.",
			returns: "{timezone, local, iso}: the time written out in that zone, and in UTC.",
			example: { timezone: "Asia/Tokyo" },
		},
		run: async ({ timezone }) => {
			const zone = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone
			const now = new Date()
			const local = new Intl.DateTimeFormat("en-GB", {
				timeZone: zone,
				dateStyle: "full",
				timeStyle: "long",
			}).format(now)
			return { timezone: zone, local, iso: now.toISOString() }
		},
	},
	{
		name: "http_status",
		description:
			"Whether a web address answers: its HTTP status, the final address after redirects, and how long it took. Sends a GET (or HEAD) and reads no more than the headers.",
		kind: "read",
		input: {
			type: "object",
			properties: {
				url: { type: "string", description: "http:// or https:// address" },
				method: { type: "string", enum: ["GET", "HEAD"], description: "default GET" },
				timeout_seconds: { type: "number", description: "default 10" },
			},
			required: ["url"],
		},
		guide: {
			when: "To know whether a site or an API is up. It doesn't read the page: fetch_web_content does.",
			returns: "{url, ok, status, final_url, content_type, ms}, or {url, ok: false, error} when it can't connect.",
			watch: "ok is false for a 404 or a 500 too: the server answered then, so look at status. Some servers refuse HEAD.",
			example: { url: "https://example.com", method: "GET" },
		},
		run: async ({ url, method = "GET", timeout_seconds }, ctx) => {
			if (!/^https?:\/\//i.test(url)) throw new Error("url must start with http:// or https://")
			const started = Date.now()
			const controller = new AbortController()
			const timer = setTimeout(() => controller.abort(), (timeout_seconds ?? DEFAULT_TIMEOUT_MS / 1000) * 1000)
			try {
				const response = await ctx.fetch(url, { method, redirect: "follow", signal: controller.signal })
				response.body?.cancel().catch(() => {})
				return {
					url,
					status: response.status,
					ok: response.ok,
					status_text: response.statusText,
					final_url: response.url,
					content_type: response.headers.get("content-type"),
					ms: Date.now() - started,
				}
			} catch (error) {
				return {
					url,
					ok: false,
					error: controller.signal.aborted ? "timed out" : String(error?.cause?.code ?? error?.message ?? error),
					ms: Date.now() - started,
				}
			} finally {
				clearTimeout(timer)
			}
		},
	},
]
