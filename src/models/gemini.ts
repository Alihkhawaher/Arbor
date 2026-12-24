/** Google's `generateContent`, as Gemini speaks it at Google's own address and in its cloud. */

import type { ModelAnswer, Thinking } from "../api";
import type { End, Out } from "./answer";
import { all, argsOf, isObject, type Json, num, str, under } from "./common";
import { type Ask, type Medium, parts } from "./files";
import type { Talk } from "./talk";
import type { Target } from "./target";

/** Google's own word for a call that another model made: without a signature the whole request is refused. */
const UNSIGNED = "skip_thought_signature_validator";

type Words = Partial<Record<Thinking, string | number>>;

/** Google's word for each level, or a number of tokens. Models before 2.5, and Google's open ones, refuse to be asked. */
function wordsOf(model: string): Words {
	if (!/^gemini-/.test(model) || /^gemini-(1|2\.0)/.test(model)) return {};
	const levels = { low: "low", medium: "medium", high: "high" };
	if (/^gemini-2\.5/.test(model)) return { ...(/pro/.test(model) ? {} : { off: 0 }), low: 1_024, medium: 8_192, high: 24_576 };
	// "minimal" is all but no thinking; the others can't be turned off.
	const least = /^gemini-(helium|3(\.[1-6])?-flash)/.test(model) ? { off: "minimal" } : {};
	return { ...least, ...levels, ...(/^gemini-(helium|4-(neon|hydrogen))/.test(model) ? { max: "xhigh" } : {}) };
}

export const geminiLevels = (model: string) => Object.keys(wordsOf(model)) as Thinking[];

function thinkingOf(model: string, level: Thinking): Json {
	const words = wordsOf(model);
	if (!Object.keys(words).length) return null;
	const word = words[level];
	const field = typeof word === "number" ? "thinkingBudget" : "thinkingLevel";
	return { ...(word === undefined ? {} : { [field]: word }), includeThoughts: word !== 0 };
}

export function gemini(at: Target, ask: Ask, out: Out): Talk {
	const cloud = at.line.format === "vertex";
	const model = ask.model.id;
	const by = at.by(model);
	const thinking = thinkingOf(model, ask.thinking);
	const config = {
		...(ask.maxOutput ? { maxOutputTokens: ask.maxOutput } : {}), ...(thinking ? { thinkingConfig: thinking } : {}),
	};
	// The cloud doesn't know ids on calls: there the results answer them in their order.
	const idOf = (id: string) => (cloud ? {} : { id });
	const callOf = ({ id, name, args }: ModelAnswer["calls"][number]): Json =>
		({ functionCall: { ...idOf(id), name, args: argsOf(args) } });

	const answerOf = ({ text, calls, sealed }: ModelAnswer): Json[] => {
		const own = sealed?.format === "gemini" ? (sealed.data as Json) : null;
		if (own?.by !== by) {
			const made = calls.map(callOf);
			if (made.length && !/^gemini-2/.test(model)) made[0].thoughtSignature = UNSIGNED;
			return [...(text ? [{ text }] : []), ...made];
		}
		let from = 0;
		return all(own.parts).flatMap(({ call: id, length, thought, signature }): Json[] => {
			const call = calls.find((call) => call.id === id);
			if (id && !call) return [];
			const part = call ? callOf(call)
				: thought === undefined ? { text: text.slice(from, from + num(length)) } : { thought: true, text: thought };
			from += num(length);
			return [{ ...part, ...(signature ? { thoughtSignature: signature } : {}) }];
		});
	};

	const contents = ask.messages.map((message): Json => {
		if (message.role === "model") return { role: "model", parts: answerOf(message.answer) };
		if (message.role === "user") return { role: "user", parts: parts(message.text, message.files, words, place) };
		// All results first, as they answer the calls one by one; then their files.
		const results: Json[] = message.results.map(({ id, name, ok, text }) =>
			({ functionResponse: { ...idOf(id), name, response: ok ? { result: text } : { error: text } } }));
		const files = message.results.flatMap(({ name, files }) =>
			files.length ? parts(`[Files of the result of ${name}]`, files, words, place) : []);
		return { role: "user", parts: [...results, ...files] };
	});
	const body = {
		...(Object.keys(config).length ? { generationConfig: config } : {}),
		...(ask.tools.length ? {
			tools: [{ functionDeclarations: ask.tools
				.map(({ name, about, schema }) => ({ name, description: about, parametersJsonSchema: schema })) }],
		} : {}),
		...(ask.system ? { systemInstruction: { parts: [words(ask.system)] } } : {}),
		// The last, so that a longer conversation begins with the bytes of the shorter one.
		contents: contents.filter(({ parts }) => parts.length),
	};
	const reader = new Reader(at, out);
	return {
		page: `${cloud ? "/publishers/google" : ""}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
		body, read: (event) => reader.read(event), sealed: () => reader.sealed(by),
	};
}

const words = (text: string): Json => ({ text });
const place = ({ type, data }: Medium): Json => ({ inlineData: { mimeType: type, data } });

/** A part of the answer: a text's length, a call's place, or a thought, each with its signature. */
interface Part { length?: number; place?: number; thought?: string; signature: string }

const ENDS: Record<string, End> = { STOP: "done", MAX_TOKENS: "length", CONTINUATION: "length" };

class Reader {
	private readonly parts: Part[] = [];

	constructor(private readonly at: Target, private readonly out: Out) {}

	/** The stream has no last event of its own: it is whole once it has said why it ends. */
	read(event: Json): boolean {
		const { out } = this;
		const usage = event.usageMetadata; // Said again with every piece, each time for the whole so far.
		out.count({
			prompt: num(usage?.promptTokenCount), cached: num(usage?.cachedContentTokenCount),
			written: num(usage?.candidatesTokenCount) + num(usage?.thoughtsTokenCount), hidden: num(usage?.thoughtsTokenCount),
		});
		if (event.promptFeedback?.blockReason) out.end = "refused";
		const candidate = event.candidates?.[0];
		for (const part of all(candidate?.content?.parts)) this.part(part);
		const reason = str(candidate?.finishReason);
		if (/^(MALFORMED_|UNEXPECTED_TOOL_CALL|TOO_MANY_TOOL_CALLS|MISSING_THOUGHT|OTHER)/.test(reason)) {
			throw this.at.lost("wrote an answer that can't be read");
		}
		if (reason && reason !== "FINISH_REASON_UNSPECIFIED") out.end = under(ENDS, reason) ?? "refused";
		return false;
	}

	private part(part: Json) {
		const { out } = this;
		const signature = str(part?.thoughtSignature);
		const made: Part = { signature };
		if (part?.functionCall) {
			const { id, name, args } = part.functionCall;
			made.place = out.call(str(id), str(name));
			if (isObject(args)) out.args(made.place, JSON.stringify(args));
		} else if (typeof part?.text !== "string") return;
		else if (part.thought) {
			made.thought = part.text;
			out.think(part.text);
		} else {
			made.length = part.text.length;
			out.say(part.text);
		}
		// One text comes in many pieces. A piece with a signature stays by itself.
		const last = signature || this.parts.at(-1)?.signature ? undefined : this.parts.at(-1);
		if (last?.length !== undefined && made.length !== undefined) last.length += made.length;
		else if (last?.thought !== undefined && made.thought !== undefined) last.thought += made.thought;
		else this.parts.push(made);
	}

	sealed(by: string): Json {
		if (!this.parts.some(({ signature }) => signature)) return null;
		return {
			by,
			// A summary of the thinking is no use to the model; its signature is.
			parts: this.parts.filter(({ length, place, signature }) => signature || length || place !== undefined)
				.map(({ place, ...part }) => (place === undefined ? part : { call: this.out.calls[place].id, signature: part.signature })),
		};
	}
}
