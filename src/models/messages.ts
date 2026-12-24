/** Anthropic's messages: Claude's own format, in Amazon's and Google's clouds too, and that of servers that offer it as well. */

import type { ModelAnswer, Thinking } from "../api";
import type { End, Out } from "./answer";
import { all, argsOf, fitId, isObject, type Json, num, Print, str, under } from "./common";
import { type Ask, type Medium, parts } from "./files";
import { thinkingFor } from "./table";
import type { Talk } from "./talk";
import type { Target } from "./target";

// ---- What a Claude can do -------------------------------------------------------------------------------------------

/** The family and version (4.6 is 406) in any of the ways clouds and gateways write a Claude's name; null for another model. */
export function claudeOf(model: string): { family: string; version: number } | null {
	const name = model.split("claude-")[1];
	if (name === undefined) return null;
	const family = /opus|sonnet|haiku|fable|mythos/.exec(name)?.[0] ?? "";
	// A date is no version. A name without a number is a model that is newer than this.
	const [, major = "99", minor = "0"] = /(?:^|[-.@:/])(\d{1,2})(?:[-.](\d{1,2}))?(?!\d)/.exec(name) ?? [];
	return { family, version: Number(major) * 100 + Number(minor) };
}

/** The ways a model thinks: "adaptive" with an effort, or with a budget of tokens. How it is turned off; empty when it can't be. */
function waysOf(model: string, newer: boolean) {
	const claude = claudeOf(model);
	if (!claude) return { adaptive: newer, effort: newer, off: "disabled", itself: false, signs: false };
	const { family, version } = claude;
	const adaptive = version >= 406;
	const off = version <= { opus: 500, sonnet: 500, haiku: 505 }[family]! ? "disabled"
		: family === "sonnet" && version === 505 ? "between_tools" : "";
	// `itself`: it thinks when nothing is said about it. `signs`: it takes its thinking back only with a signature.
	return { adaptive, effort: adaptive || (family === "opus" && version === 405), off, itself: version >= 500, signs: true };
}

export function claudeLevels(model: string): Thinking[] {
	const { adaptive, off } = waysOf(model, false);
	return [...(off ? ["off" as const] : []), "low", "medium", "high", ...(adaptive ? ["max" as const] : [])];
}

const BUDGET: Partial<Record<Thinking, number>> = { low: 4_096, medium: 12_288, high: 24_576, max: 32_000 };

// ---- What is asked --------------------------------------------------------------------------------------------------

export type Block = { type: string; [name: string]: Json };
const isThinking = ({ type }: Block) => type === "thinking" || type === "redacted_thinking";

export function messages(at: Target, ask: Ask, out: Out): Talk {
	const { line } = at;
	const { model, thinking } = ask;
	const id = encodeURIComponent(model.id).replaceAll("%40", "@");
	const by = at.by(model.id);
	const ways = waysOf(model.id, !!line.think);
	const most = Math.min(ask.maxOutput || Number.POSITIVE_INFINITY, model.maxOutput || line.most || 32_000);
	const print = new Print();
	const tools = ask.tools.map(({ name, about, schema }) =>
		({ name, description: about, input_schema: schema, ...(line.eager ? { eager_input_streaming: true } : {}) }));
	if (tools.length) print.add(tools);
	if (ask.system) print.add(ask.system);
	const turns = turnsOf(ask, by, print);

	const asked: Json = {};
	if (thinking === "off" && ways.off) asked.thinking = { type: ways.off };
	else if (ways.adaptive ? thinking !== "default" || ways.itself : false) {
		// Newer models keep their thinking to themselves unless a summary is asked for.
		asked.thinking = { type: "adaptive", display: "summarized" };
	} else if (thinking !== "default") {
		const budget = Math.min(BUDGET[thinking] ?? 0, Math.floor(most / 2));
		// In a row of calls these want the thinking that began it, and don't think again within it. Another model's has none.
		const last = turns.findLastIndex(({ role, content }) => role === "user" && content[0].type !== "tool_result");
		const begun = last === turns.length - 1 || isThinking(turns[last + 1].content[0]);
		if (budget >= 1024 && begun) asked.thinking = { type: "enabled", budget_tokens: budget };
	}
	const effort = line.think ? thinkingFor(line, model.id, thinking).reasoning_effort : thinking;
	if (ways.effort && effort && thinking !== "default" && thinking !== "off") asked.output_config = { effort };

	// The server keeps everything up to a mark: the last message, the one before, where the next request finds it, and the
	// system prompt, for other sessions.
	const keep = { cache_control: { type: "ephemeral" } };
	for (const { content } of turns.filter(({ role }) => role === "user").slice(-2)) content.push({ ...content.pop()!, ...keep });

	const cloud = line.format === "bedrock" ? "bedrock-2023-05-31" : line.format === "vertex" ? "vertex-2023-10-16" : "";
	const body = {
		// In a cloud the address names the model, and the body the version.
		...(cloud ? { anthropic_version: cloud } : { model: model.id }),
		max_tokens: most,
		...(line.format === "bedrock" ? {} : { stream: true }),
		...asked,
		...(tools.length ? { tools } : {}),
		...(ask.system ? { system: [{ type: "text", text: ask.system, ...keep }] } : {}),
		messages: turns,
	};
	const reader = new Reader((event) => at.broke(event), out);
	return {
		page: line.format === "bedrock" ? `/model/${id}/invoke-with-response-stream`
			: line.format === "vertex" ? `/publishers/anthropic/models/${id}:streamRawPredict` : "/messages",
		body,
		read: (event) => reader.read(event),
		sealed: () => reader.sealed(by, print, ways.signs),
	};
}

export function turnsOf(ask: Pick<Ask, "messages">, by: string, print: Print): { role: string; content: Block[] }[] {
	const turns: { role: string; content: Block[] }[] = [];
	for (const message of ask.messages) {
		const content = message.role === "user" ? parts<Block>(message.text, message.files, words, place)
			: message.role === "results" ? message.results.map(resultOf) : answerOf(message.answer, by, print);
		if (!content.length) continue;
		const role = message.role === "model" ? "assistant" : "user";
		print.add([role, content.filter((block) => !isThinking(block))]);
		turns.push({ role, content });
	}
	return turns;
}

const words = (text: string): Block => ({ type: "text", text });

function place({ kind, type, data }: Medium): Block | null {
	if (kind !== "image" && kind !== "pdf") return null;
	return { type: kind === "pdf" ? "document" : "image", source: { type: "base64", media_type: type, data } };
}

function resultOf({ id, ok, text, files }: Extract<Ask["messages"][number], { role: "results" }>["results"][number]): Block {
	// An error without a word is refused.
	const content = files.length ? parts(text, files, words, place) : text || (ok ? "" : "It failed.");
	return { type: "tool_result", tool_use_id: fitId(id), content, ...(ok ? {} : { is_error: true }) };
}

const callOf = ({ id, name, args }: ModelAnswer["calls"][number]): Block =>
	({ type: "tool_use", id: fitId(id), name, input: argsOf(args) });

export function answerOf(answer: ModelAnswer, by: string, before: Print): Block[] {
	const { text, calls, sealed } = answer;
	const own = sealed?.format === "messages" ? (sealed.data as Json) : null;
	if (own?.by !== by) return [...(text.trim() ? [words(text)] : []), ...calls.map(callOf)];
	// In the order it came. The newest models refuse the whole request when anything before a thinking has changed, as after
	// compacting: then the thinking stays out.
	const same = own.after === before.text();
	let from = 0;
	return all(own.blocks).flatMap((block): Block[] => {
		if (block.type === "tool_use") return calls.filter((call) => call.id === block.id).map(callOf);
		if (block.type !== "text") return same ? [block] : [];
		const said = text.slice(from, from + block.length);
		from += block.length;
		return said.trim() ? [words(said)] : [];
	});
}

// ---- What comes back ------------------------------------------------------------------------------------------------

const ENDS: Record<string, End> = { max_tokens: "length", model_context_window_exceeded: "length", refusal: "refused" };

export class Reader {
	/** Each block with the server's number for it. A text has its length, a call its place. */
	private readonly blocks: { index: number; block: Block; place: number; given: boolean }[] = [];
	private readonly prompt = { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

	constructor(private readonly broke: (event: Json) => Error, private readonly out: Out) {}

	/** True at the last event. */
	read(event: Json): boolean {
		const { out } = this;
		const found = this.blocks.findLast(({ index }) => index === event.index);
		switch (event.type) {
			case "message_start": {
				this.usage(event.message?.usage);
				if (out.said.prompt) out.reading(out.said.prompt, out.said.prompt, out.said.cached);
				break;
			}
			case "content_block_start":
				this.start(num(event.index), event.content_block);
				break;
			case "content_block_delta":
				if (found) this.delta(found, event.delta);
				break;
			case "content_block_stop":
				// Some give a call's arguments whole at its start.
				if (found && found.place >= 0 && !found.given && Object.keys(found.block.input).length) {
					out.args(found.place, JSON.stringify(found.block.input));
				}
				break;
			case "message_delta": {
				this.usage(event.usage);
				out.count({ written: num(event.usage?.output_tokens) });
				const reason = str(event.delta?.stop_reason);
				if (reason) out.end = under(ENDS, reason) ?? "done";
				break;
			}
			case "message_stop":
				return true;
			case "error":
				throw this.broke(event);
		}
		return false;
	}

	private start(index: number, block: Json) {
		const { out } = this;
		const entry = { index, block: { ...block, type: str(block?.type) }, place: -1, given: false };
		this.blocks.push(entry);
		if (entry.block.type === "text") {
			entry.block = { type: "text", length: 0 };
			this.delta(entry, block);
		} else if (entry.block.type === "tool_use") {
			entry.block.input = isObject(block.input) ? block.input : {};
			entry.place = out.call(str(block.id), str(block.name));
		} else if (isThinking(entry.block)) {
			out.thinks();
			out.think(str(block.thinking));
		}
	}

	private delta(entry: Reader["blocks"][number], delta: Json) {
		const { block, place } = entry;
		const { out } = this;
		if (block.type === "text") {
			out.say(str(delta?.text));
			block.length += str(delta?.text).length;
		} else if (block.type === "thinking") {
			// It may say that it thinks, though not what.
			if (delta?.type === "thinking_delta" && !delta.thinking) out.thinks();
			block.thinking = str(block.thinking) + str(delta?.thinking);
			block.signature = str(block.signature) + str(delta?.signature);
			out.think(str(delta?.thinking));
		} else if (place >= 0 && str(delta?.partial_json)) {
			entry.given = true;
			out.args(place, delta.partial_json);
		}
	}

	private usage(usage: Json) {
		// Some know them only at the end, and say 0 before.
		for (const name of Object.keys(this.prompt) as (keyof Reader["prompt"])[])
			this.prompt[name] = num(usage?.[name]) || this.prompt[name];
		const { input_tokens: fresh, cache_read_input_tokens: cached, cache_creation_input_tokens: stored } = this.prompt;
		this.out.count({ prompt: fresh + cached + stored, cached, stored });
	}

	/** The thinking whole; of the rest, only what isn't in the answer already. */
	sealed(by: string, print: Print, signs: boolean): Json {
		const blocks = this.blocks.flatMap(({ block, place }): Block[] => {
			if (block.type === "text") return block.length ? [block] : [];
			if (place >= 0) return [{ type: "tool_use", id: this.out.calls[place].id }];
			if (block.type === "redacted_thinking") return [block];
			// One that was cut has no signature yet.
			if (block.type !== "thinking" || (signs && !block.signature)) return [];
			return [{ type: "thinking", thinking: str(block.thinking), ...(block.signature ? { signature: block.signature } : {}) }];
		});
		return blocks.some(isThinking) ? { by, after: print.text(), blocks } : null;
	}
}
