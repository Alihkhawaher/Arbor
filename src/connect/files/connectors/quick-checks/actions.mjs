const text = (description, more) => ({ type: "string", description, ...more });

const LONGEST = 2000; // Characters of an answer that are given back.
const isWeb = (url) => /^https?:\/\//i.test(url);
const reason = (error) => (error.name === "TimeoutError" ? "no answer in time" : String(error.cause?.code ?? error.message));

export const actions = [
	{
		name: "time_now",
		description: "The date and time now, here or in another time zone.",
		kind: "read",
		input: {
			type: "object", properties: { timezone: text("An IANA name such as Asia/Tokyo. Without it, this computer's zone.") },
		},
		guide: {
			when: "When the real date or time matters, or the time at a place. Don't guess either.",
			returns: "{ timezone, local, utc }: the time written out for that zone, and in UTC.",
			example: { timezone: "Asia/Tokyo" },
		},
		run({ timezone = Intl.DateTimeFormat().resolvedOptions().timeZone }) {
			const now = new Date();
			const local = new Intl.DateTimeFormat("en-GB", {
				timeZone: timezone, dateStyle: "full", timeStyle: "long",
			}).format(now);
			return { timezone, local, utc: now.toISOString() };
		},
	},
	{
		name: "http_status",
		description: "Whether a web address answers: its status, where it leads on to, and how long it took. It doesn't read the "
			+ "page.",
		kind: "read",
		input: {
			type: "object",
			properties: {
				url: text("An address with http:// or https://."),
				method: text("GET without it.", { enum: ["GET", "HEAD"] }),
				seconds: { type: "number", description: "How long to wait. 10 without it." },
			},
			required: ["url"],
		},
		guide: {
			when: "To know whether a site or a service is up.",
			returns: "{ ok, status, leadsTo, type, ms }, or { ok: false, error, ms } when nobody answers.",
			watch: "ok is also false for a 404 or a 500, where a server did answer: look at status. Some servers refuse HEAD. It "
				+ "doesn't go on to leadsTo by itself: call it for that address, if it matters.",
			example: { url: "https://example.com" },
		},
		async run({ url, method = "GET", seconds = 10 }, ctx) {
			if (!isWeb(url)) throw new Error("url must begin with http:// or https://");
			const began = Date.now();
			const took = () => Date.now() - began;
			try {
				// A page elsewhere mustn't lead to an address in the user's own network: for that one Arbor asks.
				const reply = await ctx.fetch(url, { method, redirect: "manual", signal: AbortSignal.timeout(seconds * 1000) });
				void reply.body?.cancel().catch(() => {});
				const to = reply.headers.get("location");
				return {
					ok: reply.status < 400, status: reply.status, leadsTo: to && URL.canParse(to, url) ? new URL(to, url).href : null,
					type: reply.headers.get("content-type"), ms: took(),
				};
			} catch (error) {
				return { ok: false, error: reason(error), ms: took() };
			}
		},
	},
	{
		name: "webhook_try",
		description: "Sends JSON to a web address by POST, to try out a webhook, and gives back what it answers.",
		kind: "write",
		input: {
			type: "object",
			properties: {
				url: text("An address with http:// or https://."), body: { type: "object", description: "What is sent, as JSON." },
			},
			required: ["url", "body"],
		},
		guide: {
			when: "To see whether a webhook takes what you send it.",
			returns: "{ ok, status, answer, cut }: the answer's text, and whether only its beginning is here.",
			watch: "It really happens: whatever listens there acts on it. Send made-up data, and each try once.",
			example: { url: "https://example.com/hook", body: { event: "test" } },
		},
		guard: {
			why: "What was sent can't be taken back, and at a wrong address a stranger reads it.",
			after: [{ action: "http_status", same: ["url"], minutes: 30 }],
			check: ({ url }) => isWeb(url) || "url must begin with http:// or https://",
		},
		async run({ url, body }, ctx) {
			const reply = await ctx.fetch(url, {
				method: "POST", body: JSON.stringify(body), redirect: "error",
				headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(30_000),
			}).catch((error) => {
				throw new Error(
					`Nothing came back (${reason(error)}). It may have arrived all the same: ask before you send it again.`
				);
			});
			const answer = await reply.text();
			return { ok: reply.ok, status: reply.status, answer: answer.slice(0, LONGEST), cut: answer.length > LONGEST };
		},
	},
];
