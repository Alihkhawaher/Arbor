const text = (description, more) => ({ type: "string", description, ...more });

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
		description: "Whether a web address answers: its status, the address it led to, and how long it took. It doesn't read the "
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
			returns: "{ ok, status, address, type, ms }, or { ok: false, error, ms } when nobody answers.",
			watch: "ok is also false for a 404 or a 500, where a server did answer: look at status. Some servers refuse HEAD.",
			example: { url: "https://example.com" },
		},
		async run({ url, method = "GET", seconds = 10 }, ctx) {
			if (!/^https?:\/\//i.test(url)) throw new Error("url must begin with http:// or https://");
			const began = Date.now();
			const took = () => Date.now() - began;
			try {
				const reply = await ctx.fetch(url, { method, signal: AbortSignal.timeout(seconds * 1000) });
				void reply.body?.cancel().catch(() => {});
				return {
					ok: reply.ok, status: reply.status, address: reply.url, type: reply.headers.get("content-type"), ms: took(),
				};
			} catch (error) {
				return {
					ok: false,
					error: error.name === "TimeoutError" ? "no answer in time" : String(error.cause?.code ?? error.message),
					ms: took(),
				};
			}
		},
	},
];
