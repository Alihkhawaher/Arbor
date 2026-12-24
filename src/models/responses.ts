/** OpenAI's responses: what its newest models want for work with tools, and some others offer too. */

import { basename } from "node:path";
import type { ModelAnswer } from "../api";
import type { Out } from "./answer";
import { all, argsText, fitId, type Json, num, str } from "./common";
import { type Ask, type Media, type Medium, parts } from "./files";
import { thinkingFor } from "./table";
import type { Talk } from "./talk";
import type { Target } from "./target";

/** `summary`: ask for a summary of the thinking. OpenAI refuses that until it knows who an organization is. */
export function responses(at: Target, ask: Ask, out: Out, summary: boolean): Talk {
	const { line } = at;
	const by = at.by(ask.model.id);
	// A model that doesn't think refuses the field.
	const thinks = ask.model.thinking.length > 0;
	const body = {
		model: ask.model.id,
		stream: true,
		store: false, // Nothing is kept there: each request holds the whole conversation, with the thinking in its sealed form.
		...(ask.maxOutput ? { max_output_tokens: ask.maxOutput } : {}),
		...(thinks ? { reasoning: { ...(summary ? { summary: "auto" } : {}),
			...thinkingFor(line, ask.model.id, ask.thinking).reasoning } } : {}),
		...(thinks ? { include: ["reasoning.encrypted_content"] } : {}),
		...(line.session && ask.session ? { [line.session]: ask.session } : {}),
		...line.extra,
		...(ask.tools.length ? {
			// Strict would rewrite the schema, and the model had to fill in every field that may be left out.
			tools: ask.tools.map(({ name, about, schema }) =>
				({ type: "function", name, description: about, parameters: schema, strict: false })),
		} : {}),
		...(ask.system ? { instructions: ask.system } : {}),
		// The last, so that a longer conversation begins with the bytes of the shorter one.
		input: ask.messages.flatMap((message): Json[] =>
			message.role === "user" ? [{ role: "user", content: contentOf(message.text, message.files) }]
			: message.role === "model" ? answerOf(message.answer, by)
			: message.results.map(({ id, text, files }) =>
				({ type: "function_call_output", call_id: fitId(id), output: contentOf(text, files) }))),
	};
	const reader = new Reader(at, out);
	return { page: "/responses", body, read: (event) => reader.read(event), sealed: () => reader.sealed(by) };
}

const words = (text: string): Json => ({ type: "input_text", text });
const contentOf = (text: string, files: Media): Json => (files.length ? parts(text, files, words, place) : text);

function place({ kind, type, data, path }: Medium): Json {
	const url = `data:${type};base64,${data}`;
	if (kind === "image") return { type: "input_image", detail: "auto", image_url: url };
	return kind === "pdf" ? { type: "input_file", filename: basename(path), file_data: url } : null;
}

const said = (text: string): Json => ({ role: "assistant", content: text });
const callOf = ({ id, name, args }: ModelAnswer["calls"][number]): Json =>
	({ type: "function_call", call_id: fitId(id), name, arguments: argsText(args) });

function answerOf({ text, calls, sealed }: ModelAnswer, by: string): Json[] {
	const own = sealed?.format === "responses" ? (sealed.data as Json) : null;
	if (own?.by !== by) return [...(text ? [said(text)] : []), ...calls.map(callOf)];
	const items = all(own.items).flatMap((item): Json[] => {
		if (item.type === "function_call") return calls.filter((call) => call.id === item.id).map(callOf);
		if (item.type !== "message") return [item];
		return [{ ...said(text.slice(item.from, item.to)), ...(item.phase ? { phase: item.phase } : {}) }];
	});
	// A thinking that led to nothing, as when the answer was cut, is refused.
	while (items.at(-1)?.type === "reasoning") items.pop();
	return items;
}

type Item =
	| { type: "message"; from: number; to: number; phase: string } // Its place in the answer's text.
	| { type: "function_call"; place: number; given: boolean }
	| { type: "reasoning"; given: boolean; whole: Json };

class Reader {
	private readonly items = new Map<number, Item>();
	private refused = false;

	constructor(private readonly at: Target, private readonly out: Out) {}

	/** True at the last event. */
	read(event: Json): boolean {
		const { out } = this;
		const index = num(event.output_index);
		const delta = str(event.delta);
		switch (event.type) {
			case "response.output_item.added":
				this.start(index, event.item);
				break;
			case "response.refusal.delta":
				this.refused = true;
				this.say(index, delta);
				break;
			case "response.output_text.delta":
				this.say(index, delta);
				break;
			case "response.reasoning_summary_part.added":
				out.thinks();
				if (num(event.summary_index)) out.think("\n\n");
				break;
			case "response.reasoning_summary_text.delta":
			case "response.reasoning_text.delta":
				this.think(index, delta);
				break;
			case "response.function_call_arguments.delta":
				this.args(index, delta);
				break;
			case "response.output_item.done":
				this.whole(index, event.item);
				break;
			case "response.completed":
			case "response.incomplete": {
				const { usage, incomplete_details: why } = event.response ?? {};
				out.count({
					prompt: num(usage?.input_tokens), cached: num(usage?.input_tokens_details?.cached_tokens),
					written: num(usage?.output_tokens),
					stored: num(usage?.input_tokens_details?.cache_write_tokens), hidden: num(usage?.output_tokens_details?.reasoning_tokens),
				});
				const cut = event.type === "response.incomplete";
				out.end = this.refused || why?.reason === "content_filter" ? "refused" : cut ? "length" : "done";
				return true;
			}
			case "response.failed":
				throw this.at.broke({ error: event.response?.error });
			case "error":
				throw this.at.broke(event);
		}
		return false;
	}

	private start(index: number, item: Json): Item | undefined {
		const { out } = this;
		const made: Item | null = item?.type === "message"
			? { type: "message", from: out.length, to: out.length, phase: str(item.phase) }
			: item?.type === "function_call" ? { type: "function_call", place: out.call(str(item.call_id), str(item.name)), given: false }
			: item?.type === "reasoning" ? { type: "reasoning", given: false, whole: null } : null;
		if (made) this.items.set(index, made);
		if (made?.type === "reasoning") out.thinks();
		return made ?? undefined;
	}

	private say(index: number, text: string) {
		const item = this.items.get(index) ?? this.start(index, { type: "message" });
		if (item?.type !== "message" || !text) return;
		// What it says on the way and its answer are two messages.
		if (item.from === item.to && this.out.length) {
			this.out.say("\n\n");
			item.from = this.out.length;
		}
		this.out.say(text);
		item.to = this.out.length;
	}

	private think(index: number, text: string) {
		const item = this.items.get(index);
		if (item?.type === "reasoning") item.given = true;
		this.out.think(text);
	}

	private args(index: number, text: string) {
		const item = this.items.get(index);
		if (item?.type !== "function_call" || !text) return;
		item.given = true;
		this.out.args(item.place, text);
	}

	/** An item is whole. Some servers give one only now, without its pieces. */
	private whole(index: number, whole: Json) {
		const before = this.items.get(index);
		const item = before?.type === whole?.type ? before : this.start(index, whole);
		if (item?.type === "message") {
			item.phase = str(whole.phase);
			const said = all(whole.content).map((part) => str(part?.text) || str(part?.refusal)).join("\n\n");
			if (item.from === item.to) this.say(index, said);
		} else if (item?.type === "function_call") {
			if (!item.given) this.args(index, str(whole.arguments));
		} else if (item) {
			item.whole = whole;
			if (!item.given) this.think(index, all(whole.summary).map((part) => str(part?.text)).join("\n\n"));
		}
	}

	sealed(by: string): Json {
		const { out } = this;
		const items = [...this.items].sort(([a], [b]) => a - b).map(([, item]) => item);
		const isSealed = (item: Item) =>
			item.type === "reasoning" ? !!item.whole?.encrypted_content : item.type === "message" && !!item.phase;
		if (!items.some(isSealed)) return null;
		return {
			by,
			items: items.flatMap((item): Json[] => {
				if (item.type === "function_call") return [{ type: item.type, id: out.calls[item.place].id }];
				if (item.type === "message") return item.from < item.to ? [item] : [];
				// Its id alone means nothing to a server that keeps nothing.
				if (!isSealed(item)) return [];
				const { status: _, ...whole } = item.whole;
				return [whole];
			}),
		};
	}
}
