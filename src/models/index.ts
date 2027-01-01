/**
 * Every model provider: a table (`table.ts`) over five formats, one file each. A request goes through `send` below: the files
 * are read, the format says what to ask, and each event of the answer goes to its reader. The user's own Claude Code and Codex are no
 * servers and have their own way (`chats.ts`).
 */

import {
	type ModelAnswer, ModelError, type ModelInfo, type ModelRequest, type Models, type Piece, type Server, type Thinking,
} from "../api";
import { eventsOf, NetError } from "../net";
import { Out } from "./answer";
import { FRAMES, framesOf } from "./bedrock";
import { chat } from "./chat";
import { chatgpt } from "./chatgpt";
import { type Json, parse } from "./common";
import { priceAt } from "./families";
import { OF_A_FILE, OF_A_LEVEL, OF_SIZE } from "./fail";
import { type Ask, type Limits, type Loaded, load, suspects } from "./files";
import { gemini } from "./gemini";
import { homesIn, ownAccounts } from "./accounts";
import type { Tokens } from "./google";
import { isLlama, listOf } from "./list";
import { claudeOf, messages } from "./messages";
import { plan } from "./plan";
import { type Find, ofApp } from "./program";
import { responses } from "./responses";
import { KEY, known, nearest } from "./table";
import type { Talk } from "./talk";
import { originOf, Target } from "./target";

const MB = 1_000_000;
/** Of each subscription: its program, and the app that may have brought it along. */
const PROGRAMS = { "claude-plan": ["Claude Code", "Claude"], "chatgpt-plan": ["Codex", "Codex"] };
const usesOf = ([program, app]: string[], command?: string[] | null) => (ofApp(command) ? `Uses the ${program} of the ${app} app` : `Uses ${program}`);
/** The levels as the user reads them. */
const CALLS: Record<Thinking, string> = { default: "", off: "off", low: "low", medium: "medium", high: "high", max: "highest" };

/** What a request to this model may hold. Many servers take 20 MB in one, which is 15 before base64. */
function limitsOf({ line, near }: Target, { id, context }: ModelInfo): Limits {
	const none = Number.POSITIVE_INFINITY;
	const all = (near ? 60 : 15) * MB;
	// Anthropic's own limits hold for a Claude wherever it is.
	const claude = { picture: line.claudePicture ?? 7.5 * MB, side: 8000, count: context > 200_000 ? 600 : 100, few: 20,
		fewSide: 3000 };
	return { all, picture: none, side: none, count: none, few: none, fewSide: none, ...(claudeOf(id) ? claude : {}), ...line.files };
}

/** The model at the price of a prompt this long. */
const priced = (at: Target, model: ModelInfo, { said }: Out): ModelInfo =>
	({ ...model, price: priceAt(at.line.id, model, said.prompt) });

/** `claude` and `codex`: the programs for the user's subscriptions; the tests have made-up ones. `folder`: for Arbor's own sign-ins. */
export function models(claude?: Find, codex?: Find, folder = ""): Models {
	const homeOf = homesIn(folder);
	const plans = { "claude-plan": plan(claude, homeOf), "chatgpt-plan": chatgpt(codex, homeOf) };
	const { take, forget, close, ...own } = ownAccounts(plans, homeOf);
	const planOf = ({ provider }: Server) => plans[provider.known as keyof typeof plans];
	const tokens: Tokens = new Map();
	const llamas = new Map<string, boolean>(); // By address and key: asked once, so that a conversation's requests stay alike.
	const noSummary = new Set<string>(); // The addresses that refuse a summary of the thinking.
	const refused = new Map<string, Thinking[]>(); // The levels that a model's server took back, whatever its list says.
	const nameOf = ({ provider }: Server, model: string) => JSON.stringify([provider.known, provider.values.url, model]);
	const leftOf = (server: Server, { id, thinking }: ModelInfo) =>
		thinking.filter((level) => !refused.get(nameOf(server, id))?.includes(level));

	async function llama(at: Target): Promise<boolean> {
		if (!at.line.llama) return false;
		const by = `${at.base} ${at.field(KEY)}`;
		let found = llamas.get(by);
		if (found === undefined) {
			found = await isLlama(at);
			if (found !== undefined) llamas.set(by, found);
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

	/** `sent` hears what went out, for the case that it is refused. */
	async function send(at: Target, request: ModelRequest, out: Out,
		sent: (messages: Loaded[], body: Json) => void): Promise<ModelAnswer> {
		const { model } = request;
		const messages = await load(request.messages, model.takes, limitsOf(at, model));
		const ask = { ...request, messages };
		let talk = await talkOf(at, ask, out);
		sent(messages, talk.body);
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
		return out.whole(at.id, priced(at, model, out), sealed && { format, data: sealed });
	}

	/** Both calls, with whatever goes wrong as a `ModelError`. */
	async function asked<T>(server: Server, signal: AbortSignal, work: (at: Target) => Promise<T>,
		add = (_: Target, error: ModelError) => error): Promise<T> {
		const at = new Target(server, signal, tokens);
		try {
			return await work(at);
		} catch (error) {
			throw add(at, signal.aborted ? new ModelError("stopped", "Stopped.") : at.fail(error));
		}
	}

	/**
	 * A level that the server refuses is left out and the next lower one asked for, or in the end none. When one passes, or fails for
	 * another reason, those before it are known as not there. When even none is refused, it wasn't the level, and the first refusal counts.
	 */
	async function atItsLevel(server: Server, request: ModelRequest, piece: (piece: Piece) => void,
		once: (request: ModelRequest) => Promise<ModelAnswer>): Promise<ModelAnswer> {
		const { model } = request;
		const name = nameOf(server, model.id);
		let [left, first] = [leftOf(server, model), null as ModelError | null];
		const gone: Thinking[] = [];
		for (;;) {
			const thinking = nearest(request.thinking, left);
			const learned = () => {
				if (!gone.length) return;
				refused.set(name, [...(refused.get(name) ?? []), ...gone]);
				const [was, now] = [gone.map((level) => `"${CALLS[level]}"`).join(" and "), CALLS[thinking]];
				piece({ type: "level", now: thinking, left, text: `${server.provider.name} doesn't know ${was} as a level of thinking for ${model.name}. `
					+ `Arbor ${thinking === "default" ? "leaves it to the server now" : `asks for "${now}" now`} and doesn't offer what it doesn't know any more.` });
			};
			try {
				const answer = await once({ ...request, thinking, model: { ...model, thinking: left } });
				learned();
				return answer;
			} catch (error) {
				const isIt = error instanceof ModelError && error.kind === "refused" && !error.begun && OF_A_LEVEL.test(error.message);
				if (isIt && thinking === "default") throw first ?? error;
				if (!isIt) {
					learned();
					throw error;
				}
				first ??= error;
				gone.push(thinking);
				left = left.filter((level) => level !== thinking);
			}
		}
	}

	return {
		known, knownHere: () => Promise.all(known.map(async (one) => {
			const command = await plans[one.id as keyof typeof plans]?.find();
			return ofApp(command) ? { ...one, about: usesOf(PROGRAMS[one.id as keyof typeof plans], command) } : one;
		})),
		accounts: { ...own, async of(id, account) {
			const [at, its] = [await plans[id as keyof typeof plans]?.account(homeOf(account)), PROGRAMS[id as keyof typeof plans]];
			return at && at.name !== null ? { name: at.name, program: its[0], about: `${usesOf(its, at.command)}, signed in as ${at.name}` } : null;
		} }, take, forget,
		origin: originOf, close: () => (Object.values(plans).forEach(({ close }) => close()), close().then(() => {})),
		async list(server, signal): Promise<ModelInfo[]> {
			const models = await (planOf(server)?.list(server, signal) ?? asked(server, signal, listOf));
			return models.map((model) => ({ ...model, thinking: leftOf(server, model) }));
		},
		send: (server, whole, signal, piece: (piece: Piece) => void) => atItsLevel(server, whole, piece, async (request) => {
			const own = planOf(server);
			if (own) return own.send(server, request, signal, piece);
			const out = new Out(piece);
			let [messages, body]: [Loaded[], Json] = [[], null];
			const sent = (...went: [Loaded[], Json]) => ([messages, body] = went);
			return asked(server, signal, (at) => send(at, request, out, sent), (at, { kind, message, wait, loads }) => {
				const said = message.slice(at.name.length);
				const files = kind === "refused" && OF_A_FILE.test(said)
					? suspects(messages, body, said, OF_SIZE.test(said), at.line.format !== "chat") : [];
				// What the server counted is paid for, whatever became of the answer.
				const usage = out.said.prompt || out.said.written || out.cost ? out.usage(at.id, priced(at, request.model, out)) : null;
				return new ModelError(kind, message, wait, out.begun, loads, files, usage);
			});
		}),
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
