/**
 * Every model provider: a table (`table.ts`) over five formats, one file each. A request goes through `send` below: the files
 * are read, the format says what to ask, and each event of the answer goes to its reader.
 */

import { type ModelAnswer, ModelError, type ModelInfo, type ModelRequest, type Models, type Piece, type Server } from "../api";
import { eventsOf, NetError } from "../net";
import { Out } from "./answer";
import { FRAMES, framesOf } from "./bedrock";
import { chat } from "./chat";
import { parse } from "./common";
import { priceAt } from "./families";
import { type Ask, filesOf, type Limits, load } from "./files";
import { gemini } from "./gemini";
import type { Tokens } from "./google";
import { isLlama, listOf } from "./list";
import { claudeOf, messages } from "./messages";
import { responses } from "./responses";
import { known, nearest } from "./table";
import type { Talk } from "./talk";
import { Target } from "./target";

const MB = 1_000_000;

/** What a request to this model may hold. Many servers take 20 MB in one, which is 15 before base64. */
function limitsOf({ line, near }: Target, { id, context }: ModelInfo): Limits {
	const none = Number.POSITIVE_INFINITY;
	const all = (near ? 60 : 15) * MB;
	// Anthropic's own limits hold for a Claude wherever it is.
	const claude = { picture: line.claudePicture ?? 7.5 * MB, side: 8000, count: context > 200_000 ? 600 : 100, few: 20,
		fewSide: 3000 };
	return { all, picture: none, side: none, count: none, few: none, fewSide: none, ...(claudeOf(id) ? claude : {}), ...line.files };
}

const NONE: ReadonlySet<string> = new Set();
/** A refusal that names a picture, a PDF, a sound or a video. */
const OF_A_FILE = /image|picture|photo|audio|video|\bpdf|\bmedia|\bdocument\b/i;

export function models(): Models {
	const tokens: Tokens = new Map();
	const llamas = new Map<string, boolean>(); // By address: asked once, so that a conversation's requests stay alike.
	const refused = new Map<string, ReadonlySet<string>>(); // By model: the files its server doesn't take.
	const noSummary = new Set<string>(); // The addresses that refuse a summary of the thinking.

	async function llama(at: Target): Promise<boolean> {
		if (!at.line.llama) return false;
		let found = llamas.get(at.base);
		if (found === undefined) {
			found = await isLlama(at);
			if (found !== undefined) llamas.set(at.base, found);
		}
		return found ?? at.line.llama === "yes";
	}

	async function talkOf(at: Target, ask: Ask, out: Out): Promise<Talk> {
		const { format } = at.line;
		if (format === "chat") return chat(at, ask, out, await llama(at));
		if (format === "responses") return responses(at, ask, out, !noSummary.has(at.base));
		if (format === "gemini" || (format === "vertex" && !claudeOf(ask.model.id))) return gemini(at, ask, out);
		return messages(at, ask, out);
	}

	/**
	 * Again without the newest files when the server refuses one of them, each time without twice as many: a picture stays in the
	 * conversation, and every later request would be refused for it as well.
	 */
	async function send(at: Target, request: ModelRequest, out: Out): Promise<ModelAnswer> {
		const by = at.by(request.model.id);
		const known = refused.get(by) ?? NONE;
		const files = [...new Set(filesOf(request.messages).reverse())].filter((path) => !known.has(path));
		let without = known;
		for (let [before, count] = [0, 0]; ; [before, count] = [count, count * 2 || 1]) {
			try {
				const answer = await once(at, request, out, without);
				// The last ones made the difference; those before them may be sent again.
				if (count) refused.set(by, new Set([...known, ...files.slice(before, count)]));
				return answer;
			} catch (error) {
				const { kind, message } = at.fail(error);
				const isLast = without.size >= known.size + files.length;
				if (isLast || out.begun || kind !== "refused" || !OF_A_FILE.test(message.slice(at.name.length))) throw error;
				without = new Set([...known, ...files.slice(0, count * 2 || 1)]);
			}
		}
	}

	async function once(at: Target, request: ModelRequest, out: Out, without: ReadonlySet<string>): Promise<ModelAnswer> {
		const { model } = request;
		const files = await load(request.messages, model.takes, limitsOf(at, model), without);
		const ask = { ...request, messages: files, thinking: nearest(request.thinking, model.thinking) };
		let talk = await talkOf(at, ask, out);
		const reply = await at.post(talk.page, talk.body, ask.session).catch(async (error) => {
			if (at.line.format !== "responses" || noSummary.has(at.base)
				|| !/reasoning summar/i.test(at.fail(error).message)) throw error;
			noSummary.add(at.base);
			talk = await talkOf(at, ask, out);
			return at.post(talk.page, talk.body, ask.session);
		});
		const type = (reply.headers["content-type"] ?? "").toLowerCase();
		if (/json|html/.test(type)) {
			const said = parse(await reply.text());
			throw said?.error ? at.broke(said) : new ModelError("refused",
				`${at.name} doesn't answer with a stream. Is the address right?`);
		}
		const last = await read(at, type.includes(FRAMES) ? framesOf(reply.bytes) : dataOf(reply.bytes), talk).catch((error) => {
			// It was whole: only its last, empty line is missing.
			if (out.end && error instanceof NetError && error.kind === "broken") return true;
			throw error;
		});
		const sealed = talk.sealed();
		// Some servers never give a reason, so words without one are an answer. A call may have been cut anywhere, and a last event
		// after nothing is what a gateway says when the server behind it broke off.
		if (!out.end && !(last && out.begun && !out.calling)) throw at.lost();
		const format = { bedrock: "messages", vertex: claudeOf(model.id) ? "messages" : "gemini" }[at.line.format as string]
			?? at.line.format;
		const price = priceAt(at.line.id, model, out.said.prompt);
		return out.whole(at.id, { ...model, price }, sealed && { format, data: sealed });
	}

	/** Both calls, with whatever goes wrong as a `ModelError`. */
	async function asked<T>(server: Server, signal: AbortSignal, work: (at: Target) => Promise<T>, begun = () => false): Promise<T> {
		const at = new Target(server, signal, tokens);
		try {
			return await work(at);
		} catch (error) {
			throw signal.aborted ? new ModelError("stopped", "Stopped.", 0, begun()) : at.fail(error, begun());
		}
	}

	return {
		known,
		list: (server, signal): Promise<ModelInfo[]> => asked(server, signal, listOf),
		async send(server, request, signal, piece: (piece: Piece) => void) {
			const out = new Out(piece);
			return asked(server, signal, (at) => send(at, request, out), () => out.begun);
		},
	};
}

async function* dataOf(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
	for await (const { data } of eventsOf(bytes)) yield data;
}

/** True when the last event came, false when the server ended the stream without one. */
async function read(at: Target, events: AsyncIterable<string>, talk: Talk): Promise<boolean> {
	for await (const data of events) {
		// What came with the same read as the stop isn't given any more.
		if (at.signal.aborted) throw new ModelError("stopped", "Stopped.");
		if (!data.trim()) continue;
		if (data.trim() === "[DONE]") return true;
		const event = parse(data);
		if (!event) throw at.lost("sent a broken piece of its answer");
		if (event.error || event.object === "error") throw at.broke(event);
		if (talk.read(event)) return true;
	}
	return false;
}
