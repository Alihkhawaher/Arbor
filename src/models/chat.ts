/** OpenAI's chat completions, as llama.cpp and most others speak them, with llama.cpp's own numbers. */

import { basename } from "node:path";
import type { ModelAnswer } from "../api";
import type { Out } from "./answer";
import { all, argsText, isObject, type Json, nineId, num, parse, Print, str, under } from "./common";
import { type Ask, type Media, type Medium, parts } from "./files";
import { claudeOf } from "./messages";
import { type Line, thinkingFor } from "./table";
import { Tags, tagged } from "./tags";
import type { Talk } from "./talk";
import type { Target } from "./target";

/** `llama`: it is a llama.cpp, which tells its progress, speeds and drafts when it is asked to. */
export function chat(at: Target, ask: Ask, out: Out, llama: boolean): Talk {
	const { line } = at;
	const by = at.by(ask.model.id);
	const claude = claudeOf(ask.model.id) !== null;
	const print = new Print();
	const tools = ask.tools.map(({ name, about, schema }) =>
		({ type: "function", function: { name, description: about, parameters: schema } }));
	if (line.details) print.add(tools);
	const body = {
		model: ask.model.id,
		stream: true,
		...(line.countsUnasked ? {} : { stream_options: { include_usage: true } }),
		...(ask.maxOutput ? { [line.maxOutput ?? "max_tokens"]: ask.maxOutput } : {}),
		...thinkingFor(line, ask.model.id, ask.thinking),
		...(line.session && ask.session ? { [line.session]: ask.session } : {}),
		...line.extra,
		...(claude ? line.forClaude : {}),
		...(llama ? { return_progress: true, timings_per_token: true } : {}),
		// Many chat templates know only on and off.
		...(llama && ask.thinking !== "default" ? { chat_template_kwargs: { enable_thinking: ask.thinking !== "off" } } : {}),
		...(tools.length ? { tools } : {}),
		// The last, so that a longer conversation begins with the bytes of the shorter one.
		messages: messagesOf(line, ask, by, claude, print),
	};
	const reader = new Reader(at, out, !!line.opens?.test(ask.model.id));
	return {
		page: "/chat/completions", body,
		read: (event) => reader.read(event),
		sealed: () => reader.sealed(by, print),
	};
}

function messagesOf(line: Line, ask: Ask, by: string, claude: boolean, print: Print): Json[] {
	const made: Json[] = ask.system ? [{ role: "system", content: ask.system }] : [];
	const id = line.mistral ? nineId : (text: string) => text;
	let printed = 0;
	const printAll = () => {
		if (line.details) for (; printed < made.length; printed++) print.add({ ...made[printed], reasoning_details: undefined });
	};
	for (const message of ask.messages) {
		printAll();
		if (message.role === "user") made.push({ role: "user", content: contentOf(message.text, message.files) });
		else if (message.role === "model") {
			const said = answerOf(line, message.answer, by, id);
			// Only Claude refuses its thinking after a change before it; others refuse a call that comes without it.
			const { after } = (message.answer.sealed?.data ?? {}) as Json;
			if (said?.reasoning_details && claude && after !== print.text()) said.reasoning_details = undefined;
			if (said) made.push(said);
		} else {
			for (const { id: call, name, text } of message.results) {
				made.push({ role: "tool", tool_call_id: id(call), ...(line.mistral ? { name } : {}), content: text });
			}
			// A tool's message holds only text here.
			for (const { name, files } of message.results) {
				if (files.length) made.push({ role: "user", content: contentOf(`[Files of the result of ${name}]`, files) });
			}
		}
	}
	printAll();
	return made;
}

const words = (text: string): Json => ({ type: "text", text });
const contentOf = (text: string, files: Media): Json => (files.length ? parts(text, files, words, place) : text);

function place({ kind, type, data, path }: Medium): Json {
	const url = `data:${type};base64,${data}`;
	if (kind === "image") return { type: "image_url", image_url: { url } };
	if (kind === "audio") {
		const format = { "audio/mpeg": "mp3", "audio/mp4": "m4a" }[type] ?? type.slice(6);
		return { type: "input_audio", input_audio: { data, format } };
	}
	if (kind === "video") return { type: "video_url", video_url: { url } };
	return { type: "file", file: { filename: basename(path), file_data: url } };
}

/** Null for an answer of thinking alone: servers refuse a message that says nothing. */
function answerOf(line: Line, answer: ModelAnswer, by: string, id: (text: string) => string): Json {
	const { text, thinking, calls, sealed } = answer;
	if (!text && !calls.length) return null;
	const message: Json = { role: "assistant", content: text || null };
	// Its thinking goes back under the name this server gave it; another may refuse a field it never sent.
	const own = sealed?.format === "chat" ? (sealed.data as Json) : null;
	if (own?.by === by) {
		if (own.chunks) message.content = [...own.chunks, ...(text ? [words(text)] : [])];
		else if (own.details) message.reasoning_details = own.details;
		else if (own.field === "tags") message.content = tagged(thinking, text);
		else if (own.field && thinking) message[own.field] = thinking;
	}
	if (line.echo) message[line.echo] ??= "";
	if (calls.length) {
		message.tool_calls = calls.map((call) =>
			({ id: id(call.id), type: "function", function: { name: call.name, arguments: argsText(call.args) } }));
	}
	return message;
}

/** One call as its pieces come: the server's number and id for it, and its place in the answer once it has a name. */
interface Call { index: number | null; id: string; place: number; early: string }

class Reader {
	private readonly tags: Tags;
	private readonly calls: Call[] = [];
	private field = ""; // The name the server gives its thinking.
	private readonly details: Json[] = []; // Signed or sealed thinking in pieces, which goes back as it is.
	private chunk: Json = null; // Mistral's: thinking as a part of the content.

	constructor(private readonly at: Target, private readonly out: Out, opens: boolean) {
		this.tags = new Tags(out, opens);
	}

	read(event: Json): boolean {
		this.numbers(event);
		const choice = event.choices?.[0];
		if (!choice) return false;
		const delta = choice.delta ?? choice.message; // Some that don't stream give the whole message.
		if (this.at.line.details) for (const piece of all(delta?.reasoning_details)) this.detail(piece);
		this.delta(delta);
		const reason = str(choice.finish_reason);
		if (/^(error|network_error|insufficient_system_resource|abort)$/.test(reason)) throw this.at.lost();
		if (reason) {
			this.out.end = /^(length|max_tokens|model_length|model_context_window_exceeded)$/.test(reason) ? "length"
				: /^(content_filter|sensitive|refusal|safety)$/.test(reason) ? "refused" : "done";
		}
		return false;
	}

	private delta(delta: Json) {
		// Some send the same thinking under both names.
		const field = ["reasoning_content", "reasoning"].find((name) => str(delta?.[name]));
		if (field) {
			this.field ||= field;
			this.tags.think(delta[field]);
		}
		if (typeof delta?.content === "string") this.tags.say(delta.content);
		for (const part of all(delta?.content)) this.part(part);
		if (str(delta?.refusal)) this.tags.say(delta.refusal); // OpenAI's word for declining.
		for (const piece of all(delta?.tool_calls)) this.call(piece);
	}

	private part(part: Json) {
		if (part?.type !== "thinking") return this.tags.say(str(part?.text));
		const text = all(part.thinking).map((one) => str(one?.text)).join("");
		this.tags.think(text);
		this.chunk ??= { type: "thinking", thinking: [{ type: "text", text: "" }] };
		this.chunk.thinking[0].text += text;
		if (part.signature) this.chunk.signature = part.signature;
	}

	/** A thinking's text comes in many pieces and is one again when it goes back; its signature comes with the last. */
	private detail(piece: Json) {
		const field = under({ "reasoning.text": "text", "reasoning.summary": "summary" }, str(piece?.type));
		const last = this.details.at(-1);
		if (!field || last?.type !== piece.type || last.index !== piece.index || last.signature) {
			this.details.push({ ...piece });
			return;
		}
		const text = str(last[field]) + str(piece[field]);
		for (const [name, value] of Object.entries(piece)) if (value !== null) last[name] = value;
		last[field] = text;
	}

	private call(piece: Json) {
		const { calls, out } = this;
		const index = typeof piece?.index === "number" ? piece.index : null;
		const [id, name] = [str(piece?.id), str(piece?.function?.name)];
		// Some number every call 0, or none at all: a new id with a name is a new call. A piece without either belongs to the last.
		let call = calls.findLast((call) =>
			index === null ? !id || call.id === id : call.index === index && (!id || !call.id || call.id === id || !name));
		const given = piece?.function?.arguments;
		// Without an id, too: when the arguments are whole, another name or more arguments with a name are the next call.
		const made = call && call.place >= 0 && out.calls[call.place];
		if (made && name && !id && (given || name !== made.name) && isObject(parse(made.args.join("")))) call = undefined;
		if (!call) {
			call = { index, id, place: -1, early: "" };
			calls.push(call);
			out.calling = true;
			this.tags.settle();
		}
		call.id ||= id;
		call.early += typeof given === "string" ? given : isObject(given) ? JSON.stringify(given) : "";
		if (call.place < 0 && name) call.place = out.call(call.id, name);
		if (call.place < 0) return;
		out.args(call.place, call.early);
		call.early = "";
	}

	private numbers(event: Json) {
		const { out } = this;
		const { timings, prompt_progress: progress } = event;
		if (progress) {
			const [done, cached] = [num(progress.processed), num(progress.cache)]; // What it read holds what the cache gave.
			out.reading(done, num(progress.total), cached, num((done - cached) / (num(progress.time_ms) / 1000)));
		}
		if (timings) {
			out.count({
				prompt: num(timings.cache_n) + num(timings.prompt_n), cached: num(timings.cache_n), written: num(timings.predicted_n),
				readSpeed: num(timings.prompt_per_second), writeSpeed: num(timings.predicted_per_second),
				drafted: num(timings.draft_n), draftsKept: num(timings.draft_n_accepted),
			});
		}
		const usage = event.usage ?? event.x_groq?.usage ?? event.choices?.[0]?.usage;
		if (!usage) return;
		const [prompt, written] = [num(usage.prompt_tokens), num(usage.completion_tokens)];
		const cached = num(usage.prompt_tokens_details?.cached_tokens) || num(usage.prompt_cache_hit_tokens)
			|| num(usage.cached_tokens);
		const time = event.time_info ?? usage; // Seconds, as Cerebras and Groq say them.
		out.count({
			prompt, cached, written, hidden: num(usage.completion_tokens_details?.reasoning_tokens),
			stored: num(usage.prompt_tokens_details?.cache_write_tokens),
			readSpeed: num((prompt - cached) / num(time.prompt_time)), writeSpeed: num(written / num(time.completion_time)),
		});
		if (typeof usage.cost === "number") out.cost = usage.cost;
	}

	sealed(by: string, print: Print): Json {
		this.tags.finish();
		if (this.chunk) return { by, chunks: [this.chunk] };
		if (this.details.length) return { by, details: this.details, after: print.text() };
		const field = this.field || (this.tags.found ? "tags" : "");
		return field ? { by, field } : null;
	}
}
