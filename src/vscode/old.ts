/**
 * Reads what the Arbor before this one left, and changes nothing of it. Its forms are known from files it wrote, not from its
 * code: whatever isn't as expected is left out, and the rest is taken.
 */

import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { ModelAnswer, ModelMessage, ModelRef, PastSession } from "../api";
import { Broken, entries, readJson } from "./moving";

type Json = Record<string, unknown>;
type Results = Extract<ModelMessage, { role: "results" }>;
/** Keeps the bytes of a picture and gives its path. */
export type Keep = (name: string, base64: string) => Promise<string>;

export const object = (value: unknown): Json =>
	value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
export const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const text = (value: unknown): string => (typeof value === "string" ? value : "");
const number = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** What the user typed, out of the mark that was put around it for the model; what was added beside it for the model goes. */
const typed = (words: string) =>
	words
		.replace(/^\s*<(user_input|task)\b[^>]*>([\s\S]*?)<\/\1>\s*$/, "$2")
		.replace(/^\s*<environment_details>[\s\S]*$/, "")
		.trim();
const heading = (words: string) => typed(words).split("\n", 1)[0].slice(0, 80);

/** The text of a tool's result, and its pictures. Results of several files or commands are a list of `query` and `result`. */
async function resultOf(content: unknown, keep: Keep, files: string[]): Promise<{ text: string; ok: boolean }> {
	// Some have such a list, or a single one, as text.
	if (typeof content === "string" && /^\[?\{"query":/.test(content)) content = parsed(content);
	if ("query" in object(content)) content = [content];
	if (!Array.isArray(content)) return { text: typeof content === "string" ? content : JSON.stringify(content ?? ""), ok: true };
	const parts: string[] = [];
	let ok = true;
	for (const part of content.map(object)) {
		if ("result" in part) {
			const inner = await resultOf(part.result, keep, files);
			parts.push(content.length > 1 ? `${text(part.query)}:\n${inner.text}` : inner.text);
			ok &&= part.success !== false && inner.ok;
		} else if (part.type === "image") {
			const path = await picture(part, keep);
			if (path) files.push(path);
		} else {
			parts.push(text(part.text) || JSON.stringify(part));
		}
	}
	return { text: parts.join("\n\n"), ok };
}

function parsed(words: string): unknown {
	try {
		return JSON.parse(words);
	} catch {
		return words;
	}
}

async function picture(block: Json, keep: Keep): Promise<string | null> {
	const source = { ...block, ...object(block.source) };
	const kind = /^image\/(png|jpeg|gif|webp)$/.exec(text(source.mediaType) || text(source.media_type))?.[1];
	return kind && text(source.data) ? keep(`picture.${kind}`, text(source.data)) : null;
}

/** One conversation. The results of an answer's calls stand together, however many messages they came in; one may be missing. */
export async function conversation(messages: unknown[], keep: Keep, model: ModelRef, begun = 0): Promise<PastSession["messages"]> {
	const all: PastSession["messages"] = [];
	let calls: ModelAnswer["calls"] = [];
	let results: Results["results"] = [];
	let at = begun;
	for (const old of messages.map(object)) {
		if (object(old.metadata).displayOnly === true) continue;
		at = number(old.ts) || at;
		const blocks = typeof old.content === "string" ? [{ type: "text", text: old.content }] : list(old.content).map(object);
		const words = (type: string) => blocks.filter((block) => block.type === type).map((block) => text((block as Json)[type]));
		if (old.role === "assistant") {
			calls = blocks.map(object)
				.filter(({ type, id, name }) => type === "tool_use" && text(id) && text(name))
				.map(({ id, name, input }) => ({ id: text(id), name: text(name), args: JSON.stringify(input ?? {}) }));
			results = [];
			const answer: ModelAnswer = {
				text: words("text").join("\n\n"), thinking: words("thinking").join("\n\n"), sealed: null,
				end: calls.length ? "calls" : "done", calls,
				usage: usageOf(object(old.metrics), model, at),
			};
			if (!answer.text && !answer.thinking && !calls.length) continue;
			all.push({ at, message: { role: "model", answer } });
		} else if (old.role === "user") {
			const files: string[] = [];
			for (const block of blocks.map(object)) {
				if (block.type === "tool_result") {
					const call = calls.find(({ id }) => id === block.tool_use_id);
					if (!call || results.some(({ id }) => id === call.id)) continue;
					const found: string[] = [];
					const result = await resultOf(block.content, keep, found);
					if (!results.length) all.push({ at, message: { role: "results", results } });
					const ok = result.ok && block.is_error !== true;
					results.push({ id: call.id, name: call.name, text: result.text, ok, files: found });
				} else if (block.type === "image") {
					const path = await picture(block, keep);
					if (path) files.push(path);
				} else if (block.type === "file" && text(block.path)) {
					files.push(text(block.path));
				}
			}
			const said = words("text").map(typed).filter(Boolean).join("\n\n");
			if (said || files.length) all.push({ at, message: { role: "user", text: said, files } });
		}
	}
	return all;
}

const usageOf = (metrics: Json, model: ModelRef, at: number): ModelAnswer["usage"] => ({
	model, at, prompt: number(metrics.inputTokens), cached: number(metrics.cacheReadTokens), written: number(metrics.outputTokens),
	readSpeed: 0, writeSpeed: 0, measured: false, firstPiece: 0, time: 0, drafted: 0, draftsKept: 0,
	cost: typeof metrics.cost === "number" ? metrics.cost : null,
});

/** A session of the old Arbor: what is known without reading its conversation, and a way to read that. */
export interface OldSession {
	id: string;
	at: number;
	/** For the user. */
	name: string;
	/** Null when nothing was ever said in it. */
	read(reader: Reader): Promise<PastSession | null>;
}
export interface Reader {
	keep: Keep;
	/** The provider here for an old name, null when there is none. */
	provider(old: string): string | null;
	/** Something small of it is lost for good. */
	left(why: string): void;
}

/**
 * All of them, the newest first. `data`: its data folder; `storage`: VS Code's folder for the extension, for its oldest form.
 * `fault` hears of what can't be read; the others are given all the same.
 */
export async function oldSessions(
	data: string, storage: string, fault: (what: string, error: unknown) => void,
): Promise<OldSession[]> {
	const found: OldSession[] = [];
	const attempt = async (what: string, work: () => Promise<void>) => work().catch((error) => fault(what, error));
	const folder = join(data, "sessions");
	const inFolder = async (own: string, id: string) => {
		for (const { name: file } of await entries(own)) {
			if (!file.endsWith(".messages.json")) continue;
			const agent = file.slice(0, -".messages.json".length);
			const main = agent === id;
			const at = Math.round((await stat(join(own, file))).mtimeMs);
			const name = `The ${main ? "" : "sub "}session of ${new Date(at).toLocaleString()} (${main ? id : agent})`;
			found.push({
				id: main ? id : `${id}__${agent}`, at, name,
				async read(reader) {
					if (!/^[\w-][\w.-]{0,120}$/.test(this.id)) throw new Broken(`"${this.id}" can't be the id of a session here. It is still in ${own}.`);
					const about = object(await readJson(join(own, `${id}.json`)).catch((error) => {
						if (!(error instanceof Broken)) throw error;
						reader.left(error.message);
					}));
					const { messages } = object(await readJson(join(own, file)));
					if (!Array.isArray(messages)) throw new Broken(`${join(own, file)} has no messages.`);
					const title = main ? text(object(about.metadata).title) || heading(text(about.prompt)) : "";
					return past({
						id: this.id, parent: main ? text(about.parent_session_id) : id, messages, title, folder: text(about.cwd),
						provider: text(about.provider), model: text(about.model),
						begun: Date.parse(text(about.started_at)), used: at,
					}, reader);
				},
			});
		}
	};
	await attempt("The list of sessions", async () => {
		for (const entry of await entries(folder)) {
			if (!entry.isDirectory()) continue;
			await attempt(`The session ${entry.name}`, () => inFolder(join(folder, entry.name), entry.name));
		}
	});
	await attempt("The list of the oldest sessions", async () => {
		for (const task of list(await readJson(join(storage, "state", "taskHistory.json"))).map(object)) {
			const id = text(task.id);
			if (!/^[\w-]+$/.test(id)) continue;
			const [at, title] = [number(task.ts), heading(text(task.task))];
			found.push({
				id, at, name: `The session "${title || id}"`,
				read: async (reader) => past({
					id, parent: "", title,
					messages: list(await readJson(join(storage, "tasks", id, "api_conversation_history.json"))),
					folder: text(task.cwdOnTaskInitialization), provider: text(task.apiProvider), model: text(task.modelId),
					begun: /^\d{13}/.test(id) ? Number.parseInt(id) : 0, used: at,
				}, reader),
			});
		}
	});
	return found.sort((a, b) => b.at - a.at);
}

/** `begun` may be unknown. The messages of the oldest form have no times: then `used` says when the session was used last. */
type Found = Record<"id" | "parent" | "title" | "folder" | "provider" | "model", string> &
	Record<"begun" | "used", number> & { messages: unknown[] };

async function past(old: Found, { keep, provider }: Reader): Promise<PastSession | null> {
	// What it ran on at its end counts, not what it began with.
	const last = object(old.messages.map((message) => object(object(message).modelInfo)).findLast(({ id }) => text(id)));
	const own = provider(text(last.provider) || old.provider);
	const model = { provider: own ?? "", model: text(last.id) || old.model };
	const messages = await conversation(old.messages, keep, model, old.begun || old.used);
	if (!messages.length) {
		if (old.messages.every((message) => object(object(message).metadata).displayOnly === true)) return null;
		throw new Broken("It has messages, but none that can be understood.");
	}
	const timed = old.messages.some((message) => number(object(message).ts));
	const first = messages.find(({ message }) => message.role === "user")?.message;
	const created = old.begun || messages[0]?.at || old.used;
	return {
		info: {
			id: old.id, folder: old.folder, recorded: false,
			title: old.title || (first?.role === "user" ? heading(first.text) : ""),
			created, updated: (timed && messages.at(-1)?.at) || old.used || created,
			parent: old.parent || null, model: own && model.model ? model : null,
		},
		messages,
	};
}
