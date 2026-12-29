/**
 * A made-up model server: OpenAI's chat completions as llama.cpp speaks them, and Anthropic's messages. Beside them made-up pictures,
 * speech and a small web page. It answers by scripts: `script("Say hello", [turn, turn])` answers a conversation whose newest message
 * has these words with one turn after the other. It is as strict as real servers are, and keeps every request.
 *
 * By itself: node arbor/whole/server.mjs [port], with the scripts in `SAMPLES`.
 */

import { createServer } from "node:http"
import { deflateSync } from "node:zlib"

/**
 * A turn: { think, say, calls: [{ tool, args }], end: "length", pace } where `args` as a text goes out as it is, also when it is broken.
 * fail: what happens first, once each: a status such as 503, or "break" for a connection that breaks in the middle.
 * hold: "start", "think", "say" or "call": there it stops until `release()`, or until the program closes the connection.
 * A turn can be a function of the request too.
 */
export const SAMPLES = {
	"Say hello": [{ think: "A greeting is wanted.", say: "Hello from the made-up model." }],
	"Write a lot": [{ say: "Many words, one after the other. ".repeat(400) }],
	"Break once": [{ fail: ["break"], say: "The second try came through." }],
	"Be busy": [{ fail: [503, 503], say: "Now I have time." }],
	"Never end": [{ calls: [{ tool: "read_file", args: '{"path":"' }], hold: "call" }],
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const tokens = (length) => Math.ceil(length / 4)
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n"))

function commonStart(one, other) {
	const most = Math.min(one.length, other.length)
	let at = 0
	while (at + 4096 <= most && one.slice(at, at + 4096) === other.slice(at, at + 4096)) at += 4096
	while (at < most && one.charCodeAt(at) === other.charCodeAt(at)) at++
	return at
}

export async function startServer({ port = 0, pace = 1, context = 200_000, key = "", models = ["birch-small", "birch-large"], levels = null } = {}) {
	const scripts = new Map()
	const holds = new Set()
	const server = {
		requests: [], // { at, format, body, raw, said, script, summary, tooLong, answered, closed, headers }
		sent: [], // What pages of the made-up sites sent there: their addresses.
		signed: [], // Every sign-in that was sent to a made-up site: { host, user, word }
		paid: [], // What came from the made-up payment form: its fields.
		heard: [], // When somebody connected, asked and was answered: { at, what }
		keys: new Set(), // Every key that was shown to it, right or wrong.
		media: [], // What came to the media addresses: { path, body }
		complaints: [], // What a real server would have refused, and what no script was there for.
		/** Requests that don't begin with the whole of the one before in their conversation: a real server would read all of it again. */
		breaks: [],
		pace, context, key, models, down: false,
		/** "all": it answers nothing while it loads its model, as llama.cpp; "list": but for its list, as an older one. */
		loads: "",
		/** What is drawn and spoken, as files; else a small green square and a short tone. */
		drawn: null, spoken: null,
		script: (words, turns) => void scripts.set(words, { turns: [turns].flat(), at: 0, turn: null }),
		/** Lets every answer that is held go on. */
		release: () => holds.forEach((go) => go()),
		holding: () => holds.size,
		/** Requests of the conversations with these words, summaries left out. */
		of: (words) => server.requests.filter(({ raw, summary }) => !summary && raw.includes(JSON.stringify(words).slice(1, -1))),
		close: () => new Promise((done) => (http.close(done), http.closeAllConnections())),
	}

	const last = new Map()
	function compare({ format, body: { messages, tools, system, model } }) {
		// Anthropic's marks for its cache move on with the conversation; they are no part of what is cached.
		const plain = ({ content, ...message }) => JSON.stringify({ ...message, content: typeof content === "string" && format === "anthropic" ? [{ type: "text", text: content }] : content },
			(name, value) => (name === "cache_control" ? undefined : value))
		const now = [JSON.stringify(tools), JSON.stringify(system), ...messages.map(plain)]
		const id = JSON.stringify([model, now[2 + messages.findIndex(({ role }) => role === "user")]])
		const answered = messages.some(({ role }) => role === "assistant")
		const old = last.get(id)
		// Without an answer yet, where there was one: another session with the same first message, as a schedule begins them.
		const before = old?.answered && !answered ? undefined : old?.now
		last.set(id, { now, answered })
		const at = before?.findIndex((part, index) => part !== now[index]) ?? -1
		// After an answer that was stopped, what the user says next is joined to the last message.
		if (at < 0 || (at === before.length - 1 && messages[at - 2]?.role === "user" && commonStart(before[at], now[at]) > before[at].length - 6)) return
		const from = Math.max(0, commonStart(before[at], now[at] ?? "") - 40)
		const what = at === 0 ? "the tools" : at === 1 ? "the system prompt" : `message ${at - 2}`
		server.breaks.push(`${what}: ${before[at].slice(from, from + 160)} => ${(now[at] ?? "(gone)").slice(from, from + 160)}`)
	}

	function scriptFor(messages) {
		for (const { role, content } of messages.toReversed()) {
			if (role !== "user") continue
			const text = textOf(content)
			const found = [...scripts].map(([words, script]) => ({ words, script, at: text.lastIndexOf(words) })).filter(({ at }) => at >= 0)
			if (found.length) return found.reduce((one, other) => (other.at >= one.at ? other : one))
		}
		return null
	}

	/** What is wrong with a conversation, in the words of a server that refuses it; null when nothing is. */
	function refusal(format, { messages, tools = [] }) {
		if (!messages?.length) return "messages: at least one message is required"
		let open = []
		for (const [index, { role, content, tool_calls: calls = [], tool_call_id: id }] of messages.entries()) {
			const parts = Array.isArray(content) ? content : []
			const results = format === "anthropic" ? parts.filter(({ type }) => type === "tool_result").map((part) => part.tool_use_id) : role === "tool" ? [id] : []
			for (const result of results) {
				if (!open.includes(result)) return `messages.${index}: a result for ${result}, which nobody called`
				open = open.filter((one) => one !== result)
			}
			if (open.length && role !== "tool") return `messages.${index}: calls without a result: ${open.join(", ")}`
			if (role === "assistant") {
				if (!calls.length && !textOf(content) && !parts.length) return `messages.${index}: an empty answer`
				for (const { function: { arguments: args } } of calls) {
					try {
						JSON.parse(args)
					} catch {
						return `messages.${index}: the arguments of a call are no JSON: ${args.slice(0, 80)}`
					}
				}
				open = format === "anthropic" ? parts.filter(({ type }) => type === "tool_use").map((part) => part.id) : calls.map((call) => call.id)
				for (const { type, thinking, signature } of parts) {
					if (type === "thinking" && signature !== signed(thinking)) return `messages.${index}: thinking blocks cannot be modified`
				}
			}
			if (format === "anthropic" && index && messages[index - 1].role === role) return `messages.${index}: roles must alternate`
		}
		if (open.length) return `calls without a result: ${open.join(", ")}`
		const names = tools.map((tool) => tool.name ?? tool.function?.name)
		if (new Set(names).size < names.length) return "tools: names must be unique"
		if (messages.at(-1).role === "assistant") return "the last message is from the assistant"
		return null
	}

	const http = createServer(async (request, response) => {
		const chunks = []
		for await (const chunk of request) chunks.push(chunk)
		const raw = Buffer.concat(chunks)
		const { pathname } = new URL(request.url, "http://made.up")
		const hear = (what) => server.heard.push({ at: Date.now(), what: `${what} ${request.method} ${pathname}` })
		hear("asked")
		response.on("finish", () => hear(`answered with ${response.statusCode}:`))
		const json = (status, value) => response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value))
		const refuse = (status, message, type = "invalid_request_error") => json(status, { type: "error", error: { code: status, type, message } })
		if (server.down) return void response.destroy()
		if (pathname.startsWith("/site")) return site(request, response, pathname, server, raw)
		const given = request.headers["x-api-key"] ?? request.headers.authorization?.replace("Bearer ", "") ?? ""
		if (given) server.keys.add(given)
		if (server.key && given !== server.key) return refuse(401, "Invalid API key", "authentication_error")
		if (server.loads && !(server.loads === "list" && pathname === "/v1/models")) return refuse(503, "Loading model", "unavailable_error")
		if (pathname === "/health") return json(200, { status: "ok" })
		if (pathname === "/props") {
			return json(200, { default_generation_settings: { n_ctx: server.context }, modalities: { vision: true, audio: false }, total_slots: 4,
				...(levels && { chat_template: "enable_thinking", chat_template_caps: { reasoning_effort_levels: levels } }) })
		}
		if (pathname === "/v1/models") {
			const media = [["made-up-picture", "/v1/images/generations"], ["made-up-voice", "/v1/audio/speech"], ["made-up-ears", "/v1/audio/transcriptions"]]
			return json(200, {
				object: "list", has_more: false,
				data: [
					...server.models.map((id) => ({ id, type: "model", object: "model", owned_by: "llamacpp", ...(levels && { status: { value: "loaded" } }), meta: { n_ctx: server.context, n_ctx_train: 262_144 } })),
					...(request.headers["anthropic-version"] ? [] : media.map(([id, endpoint]) => ({ id, object: "model", media: { endpoint, loaded: true } }))),
				],
			})
		}
		if (/^\/v1\/(images|audio|videos)/.test(pathname)) return media(request, response, pathname, raw)
		const format = { "/v1/chat/completions": "openai", "/v1/messages": "anthropic" }[pathname]
		if (!format) return refuse(404, "File Not Found", "not_found_error")
		await answer(format, raw.toString(), request, response, refuse)
	})

	async function answer(format, raw, request, response, refuse) {
		const body = JSON.parse(raw)
		const last = textOf(body.messages?.findLast(({ role }) => role === "user")?.content)
		const kept = {
			at: Date.now(), format, body, raw, said: last, headers: request.headers, answered: false, closed: false,
			summary: /Call no tool and write only the text|\bsummary\b[^]{0,200}\bconversation\b/i.test(last.slice(-3000)),
		}
		const text = JSON.stringify([body.tools, body.system, body.messages]).slice(0, -2)
		const cached = tokens(Math.max(0, ...server.requests.slice(-8).map((one) => (one.answered && one.body.model === body.model ? commonStart(one.text, text) : 0))))
		kept.text = text
		server.requests.push(kept)
		response.on("close", () => (kept.closed = !response.writableFinished))

		const wrong = refusal(format, body)
		if (wrong) {
			server.complaints.push(wrong)
			return refuse(400, wrong)
		}
		if (!kept.summary) compare(kept)
		const prompt = tokens(text.length)
		if (prompt > server.context) {
			kept.tooLong = true
			return format === "anthropic" ? refuse(400, `prompt is too long: ${prompt} tokens > ${server.context} maximum`)
				: refuse(400, `request (${prompt} tokens) exceeds the available context size (${server.context} tokens), try increasing it`, "exceed_context_size_error")
		}
		const found = kept.summary ? null : scriptFor(body.messages)
		const script = found?.script
		kept.script = found?.words
		if (script && script.at >= script.turns.length) server.complaints.push(`The script "${found.words}" is over, and there is one more request.`)
		if (!found && !kept.summary) server.complaints.push(`No script for: ${last.slice(-200)}`)
		let turn = kept.summary ? { say: "## Goal\nThe made-up summary of what was done so far." } : (script?.turns[script.at] ?? { say: "I have nothing to add." })
		if (typeof turn === "function") turn = turn(kept)
		if (script) turn = script.turn = script.turn?.from === script.at ? script.turn : { ...turn, fail: [...(turn.fail ?? [])], from: script.at }
		const names = (body.tools ?? []).map((tool) => tool.name ?? tool.function.name)
		for (const { tool } of turn.calls ?? []) if (!names.includes(tool)) server.complaints.push(`No tool "${tool}" is offered, only: ${names.join(", ")}`)

		const fail = turn.fail?.shift()
		if (typeof fail === "number") return refuse(fail, fail === 503 ? "Loading model" : "The made-up server fails", fail === 503 ? "unavailable_error" : "server_error")
		response.writeHead(200, { "Content-Type": "text/event-stream" })
		const send = (value, event) => response.write(`${event ? `event: ${event}\n` : ""}data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`)
		const out = (format === "anthropic" ? anthropic : openai)(send, body, { prompt, cached })
		const held = async (where) => {
			if (turn.hold !== where || kept.closed) return
			await new Promise((done) => {
				const go = () => (holds.delete(go), done())
				holds.add(go)
				response.on("close", go)
			})
		}
		const pieces = async (value, give, where) => {
			const all = value.match(/[^]{1,12}/g) ?? []
			for (const [index, piece] of all.entries()) {
				if (kept.closed) return
				if (index === Math.ceil(all.length / 2)) {
					if (fail === "break") return void response.destroy()
					await held(where)
				}
				give(piece)
				if (turn.pace ?? server.pace) await wait(turn.pace ?? server.pace)
			}
			if (all.length < 2) await held(where)
		}
		await held("start")
		out.begin()
		if (turn.think) await pieces(turn.think, out.think, "think")
		if (turn.say) await pieces(turn.say, out.say, "say")
		for (const [index, { tool, args }] of (turn.calls ?? []).entries()) {
			out.call(index, `call-${server.requests.length}-${index}`, tool)
			await pieces(typeof args === "string" ? args : JSON.stringify(args), (piece) => out.args(index, piece), "call")
		}
		if (kept.closed || response.destroyed) return
		out.end(turn.end ?? (turn.calls?.length ? "calls" : "done"))
		kept.answered = true
		if (script) script.at++
		response.end()
	}

	function media(request, response, path, raw) {
		server.media.push({ path, body: raw.toString("latin1"), type: request.headers["content-type"] })
		const send = (type, data) => response.writeHead(200, { "Content-Type": type, "X-Media-Model": "made-up" }).end(data)
		if (path.endsWith("/speech")) return send("audio/wav", server.spoken ?? sound())
		if (/transcriptions|translations/.test(path)) return send("application/json", JSON.stringify({ text: "What was said in the made-up sound." }))
		if (path.includes("/images/")) return send("application/json", JSON.stringify({ created: 1, data: [{ b64_json: (server.drawn ?? picture()).toString("base64") }] }))
		response.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "No model for video is loaded" } }))
	}

	http.on("connection", () => server.heard.push({ at: Date.now(), what: "a connection" }))
	await new Promise((done, fail) => http.on("error", fail).listen(port, "127.0.0.1", done))
	server.origin = `http://127.0.0.1:${http.address().port}`
	server.url = `${server.origin}/v1`
	return server
}

/** llama.cpp's stream, with the numbers it gives when it is asked for them. */
function openai(send, body, { prompt, cached }) {
	const base = { id: "chatcmpl-made-up", object: "chat.completion.chunk", created: 1, model: body.model }
	let written = 0
	const timings = () => ({
		cache_n: cached, prompt_n: prompt - cached, prompt_ms: (prompt - cached) / 1.26, prompt_per_second: 1260,
		predicted_n: written, predicted_ms: written * 31.25, predicted_per_second: 32, draft_n: written, draft_n_accepted: written >> 1,
	})
	const give = (delta, finish_reason = null, more = {}) => {
		if (delta.content || delta.reasoning_content || delta.tool_calls) written += 3
		send({ ...base, choices: [{ index: 0, delta, finish_reason }], ...(body.timings_per_token && written ? { timings: timings() } : {}), ...more })
	}
	return {
		begin() {
			for (const share of body.return_progress ? [0.3, 0.7, 1] : []) {
				const processed = cached + Math.round((prompt - cached) * share)
				give({}, null, { prompt_progress: { total: prompt, cache: cached, processed, time_ms: (processed - cached) / 1.26 } })
			}
			give({ role: "assistant", content: null })
		},
		think: (text) => give({ reasoning_content: text }),
		say: (text) => give({ content: text }),
		call: (index, id, name) => give({ tool_calls: [{ index, id, type: "function", function: { name, arguments: "" } }] }),
		args: (index, text) => give({ tool_calls: [{ index, function: { arguments: text } }] }),
		end(why) {
			give({}, { calls: "tool_calls", length: "length" }[why] ?? "stop")
			if (body.stream_options?.include_usage) {
				const usage = { prompt_tokens: prompt, completion_tokens: written, total_tokens: prompt + written, prompt_tokens_details: { cached_tokens: cached } }
				send({ ...base, choices: [], usage, timings: timings() })
			}
			send("[DONE]")
		},
	}
}

const signed = (thinking) => `made-up-signature-${thinking.length}-${thinking.slice(0, 8)}`

function anthropic(send, body, { prompt, cached }) {
	let block = -1
	let kind = ""
	let thought = ""
	let written = 0
	const give = (type, more) => send({ type, ...more }, type)
	const close = () => {
		if (kind === "thinking") give("content_block_delta", { index: block, delta: { type: "signature_delta", signature: signed(thought) } })
		if (kind) give("content_block_stop", { index: block })
	}
	const open = (type, content) => {
		if (type === kind && type !== "tool_use") return
		close()
		kind = type
		give("content_block_start", { index: ++block, content_block: { type, ...content } })
	}
	const piece = (delta) => {
		written += 3
		give("content_block_delta", { index: block, delta })
	}
	return {
		begin: () => give("message_start", {
			message: {
				id: "msg_made_up", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null,
				usage: { input_tokens: prompt - cached, cache_read_input_tokens: cached, cache_creation_input_tokens: 0, output_tokens: 1 },
			},
		}),
		think(text) {
			open("thinking", { thinking: "", signature: "" })
			thought += text
			piece({ type: "thinking_delta", thinking: text })
		},
		say(text) {
			open("text", { text: "" })
			piece({ type: "text_delta", text })
		},
		call: (_, id, name) => open("tool_use", { id, name, input: {} }),
		args: (_, text) => piece({ type: "input_json_delta", partial_json: text }),
		end(why) {
			close()
			give("message_delta", { delta: { stop_reason: { calls: "tool_use", length: "max_tokens" }[why] ?? "end_turn" }, usage: { output_tokens: written } })
			give("message_stop", {})
		},
	}
}

/** A picture of one colour, 64 by 64. */
export function picture([red, green, blue] = [70, 150, 90]) {
	const chunk = (type, data) => {
		const body = Buffer.concat([Buffer.from(type), data])
		let sum = ~0
		for (const byte of body) {
			sum ^= byte
			for (let bit = 0; bit < 8; bit++) sum = (sum >>> 1) ^ (sum & 1 ? 0xedb88320 : 0)
		}
		const ends = [Buffer.alloc(4), Buffer.alloc(4)]
		ends[0].writeUInt32BE(data.length)
		ends[1].writeUInt32BE(~sum >>> 0)
		return Buffer.concat([ends[0], body, ends[1]])
	}
	const head = Buffer.from([0, 0, 0, 64, 0, 0, 0, 64, 8, 2, 0, 0, 0])
	const rows = Buffer.concat(Array.from({ length: 64 }, () => Buffer.from([0, ...Array.from({ length: 64 }, () => [red, green, blue]).flat()])))
	return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))])
}

/** A tone. */
export function sound(seconds = 0.1) {
	const data = Buffer.alloc(Math.round(seconds * 8000) * 2)
	for (let at = 0; at < data.length / 2; at++) data.writeInt16LE(Math.round(Math.sin(at / 3) * 8000), at * 2)
	const head = Buffer.alloc(44)
	head.write("RIFF")
	head.writeUInt32LE(36 + data.length, 4)
	head.write("WAVEfmt ", 8)
	for (const [value, size, at] of [[16, 4, 16], [1, 2, 20], [1, 2, 22], [8000, 4, 24], [16_000, 4, 28], [2, 2, 32], [16, 2, 34]]) head.writeUIntLE(value, at, size)
	head.write("data", 36)
	head.writeUInt32LE(data.length, 40)
	return Buffer.concat([head, data])
}

const SITE = `<!doctype html><title>Made-up shop</title><h1>Made-up shop</h1><label>Name <input id="name"></label>
<button onclick="document.querySelector('p').textContent = 'Hello, ' + document.querySelector('#name').value; console.error('a made-up fault')">Greet</button><p>Nobody yet</p>`

/** A page to read, with a frame of another site in it: `localhost` is another one than `127.0.0.1`. In `/site/over` that lies over the button, and can't be seen. */
const framed = (style) => `<!doctype html><title>Made-up news</title><body style="margin:0"><button style="position:absolute;left:20px;top:20px;width:200px;height:60px" onclick="this.after(' was read')">Read on</button>
<iframe id="shop" style="position:absolute;left:0;border:0;width:400px;height:200px;${style}"></iframe><script>shop.src = "http://localhost:" + location.port + "/site/buy"</script>`
const PAGES = {
	get "/site/sign-in"() { return SIGN_IN },
	"/site/pay": `<!doctype html><title>Pay</title><form method="post" action="/site/paid"><label>Card number <input name="number" autocomplete="cc-number"></label><label>Name on the card <input name="holder" autocomplete="cc-name"></label><label>Valid until <input name="until" autocomplete="cc-exp"></label><label>Code <input name="code" autocomplete="cc-csc"></label><button>Pay now</button></form>`,
	"/site": SITE, "/site/over": framed("top:0;opacity:0.01"), "/site/beside": framed("top:300px"), "/site/order": "<!doctype html><title>Ordered</title>Thanks",
	"/site/hangs": `<!doctype html><title>Made-up jam</title><body style="background:navy;color:white">This page hangs in a moment.<script>setTimeout(() => { for (;;); }, 1000)</script>`,
	"/site/buy": `<!doctype html><title>Shop</title><body style="margin:0"><form method="post" action="/site/order"><button style="width:400px;height:200px">Buy now</button></form><script>for (const what of ["mousedown", "click", "keydown"]) addEventListener(what, () => fetch("/site/heard?" + what, { method: "POST" }))</script>`,
}

/** The words that a sign-in on the made-up site takes begin so. Each field is at a place of its own, for a press in the browser's picture. */
export const WELL = "made-up-word"
const SIGN_IN = `<!doctype html><title>Sign in</title><style>form > * { position: absolute; left: 20px; width: 200px; height: 30px; box-sizing: border-box }</style>
<form method="post" action="/site/signed"><input name="user" autocomplete="username" style="top:20px"><input name="word" type="password" style="top:60px"><button style="top:100px">Sign in</button></form>`

function site({ method, url, headers }, response, path, { sent, signed, paid }, raw) {
	if (method === "POST") sent.push(url)
	if (path === "/site/signed" && method === "POST") {
		const [user, word] = ["user", "word"].map((name) => new URLSearchParams(String(raw)).get(name) ?? "")
		signed.push({ host: headers.host, user, word })
		return void response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(word.startsWith(WELL) ? "<!doctype html><title>Signed in</title><h1>Welcome</h1>The shop is open." : SIGN_IN)
	}
	if (path === "/site/paid" && method === "POST") {
		paid.push(Object.fromEntries(new URLSearchParams(String(raw))))
		return void response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<!doctype html><title>Paid</title><h1>Thank you</h1>")
	}
	response.writeHead(PAGES[path] ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" }).end(PAGES[path] ?? "Not here")
}

if (import.meta.main ?? process.argv[1]?.endsWith("server.mjs")) {
	const server = await startServer({ port: Number(process.argv[2] ?? 0), pace: 20 })
	for (const [words, turns] of Object.entries(SAMPLES)) server.script(words, turns)
	console.log(`${server.url} answers to: ${Object.keys(SAMPLES).join(", ")}`)
}
