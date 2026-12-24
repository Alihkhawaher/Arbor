/**
 * Claude with the user's own subscription. Claude Code, as its maker made it and as the user signed in to it, does the asking; Arbor
 * never sees that sign-in. It has no tools of its own here, only Arbor's: a call ends the answer, and the program waits until Arbor has
 * the result. So a call is asked about, shown and counted like any other. The program is only a cache of the chat: one that goes on as it
 * began goes to the same program, and for anything else, such as after a stop, a new one is told the whole.
 */

import { createHash } from "node:crypto";
import { type ModelAnswer, ModelError, type ModelInfo, type ModelRequest, type Piece, type Server, type Thinking } from "../api";
import { Out } from "./answer";
import { all, type Json, num, Print, str } from "./common";
import { refusal } from "./fail";
import { complete } from "./families";
import { type Limits, load } from "./files";
import { answerOf, type Block, claudeOf, Reader, turnsOf } from "./messages";
import { findClaude, Program, signIn } from "./program";
import { BEYOND, GO_ON, nearest } from "./table";

const OLDEST = "2.1.355"; // The one that this was made with.
const IDLE = 5 * 60_000; // Windows lets nobody rename or delete the folder that it runs in.
const MOST = 4; // So many wait for the next message; each takes some 150 MB.
const TOOL = "mcp__arbor__"; // Before each tool's name, as the program names the tools of a server.
const HOW = "The one inside the Claude app doesn't count. Install it as https://code.claude.com/docs/en/setup says, type claude in a terminal and sign in there. Then try again here.";
const ARGS = [
	"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
	"--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands",
	"--allowedTools", "mcp__arbor", "--thinking-display", "summarized", "--settings", '{"crossSessionInbound":"refuse"}',
	"--mcp-config", '{"mcpServers":{"arbor":{"type":"sdk","name":"arbor"}}}',
];

const MB = 1_000_000;
const LIMITS: Limits = { all: 15 * MB, picture: 7.5 * MB, side: 8000, count: 100, few: 20, fewSide: 2000 };

const signedOut = (name: string) => new ModelError("key",
	`${name}: Claude Code isn't signed in. Type claude in a terminal and sign in there with your Claude account. Arbor never sees that sign-in.`);
const printOf = (value: Json) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const isOlder = (one: string, other: string) => one.localeCompare(other, "en", { numeric: true }) < 0;

/** A chat's program, and how far it knows the chat. */
class Chat {
	readonly program: Program;
	told: string[] = []; // A print of each turn that it has.
	busy = true;
	last = Date.now();
	private readonly results = new Map<string, Json>();
	private readonly calls = new Map<string, (result: Json) => void>();
	private rest?: ReturnType<typeof setTimeout>;

	constructor(command: string[], args: string[], readonly head: string, tools: ModelRequest["tools"], folder = "", most = 0) {
		const list = tools.map(({ name, about, schema }) =>
			({ name, description: about, inputSchema: schema, _meta: { "anthropic/maxResultSizeChars": 500_000 } }));
		this.program = new Program(command, [...ARGS, ...args], folder, most, ({ method, params }, answer) => {
			if (method === "initialize") answer({ protocolVersion: params?.protocolVersion, capabilities: { tools: {} },
				serverInfo: { name: "arbor", version: "1" } });
			else if (method === "tools/list") answer({ tools: list });
			else if (method === "tools/call") {
				const id = str(params?._meta?.["claudecode/toolUseId"]);
				if (this.results.has(id)) answer(this.results.get(id));
				else this.calls.set(id, answer);
				this.results.delete(id);
			} else answer(null, "Arbor doesn't know this.");
		});
	}

	/** Its first words: who is signed in, and which models there are. */
	async begin(name: string, system: string, signal: AbortSignal): Promise<Json> {
		// With none it would have the program's own.
		const said = await this.program.ask({ subtype: "initialize", systemPrompt: system || "Do what the user asks." }, signal);
		if (isOlder(str(said.claude_code_version) || "0", OLDEST)) throw new ModelError("refused",
			`${name}: this Claude Code is too old for Arbor. Type claude update in a terminal, then try again. ${OLDEST} or newer is needed.`);
		const { apiKeySource = "none", apiProvider = "firstParty" } = said.account ?? {};
		if (apiKeySource !== "none" || apiProvider !== "firstParty") throw byKey(name);
		return said;
	}

	/** Whether these turns begin with all that it knows, and it can be told the rest. */
	goesOn(head: string, turns: string[], rest: Turn[]): boolean {
		if (this.program.gone || this.busy || this.head !== head || rest.length !== 1 || rest[0].role !== "user") return false;
		if (this.told.some((print, at) => print !== turns[at])) return false;
		const results = rest[0].content.filter(({ type }) => type === "tool_result");
		// A PDF has no form as a tool's result there.
		return results.length === this.open.length && (results.length ? results.length === rest[0].content.length
			&& !JSON.stringify(results.map(({ content }) => all(content).map(({ type }) => type))).includes("document") : true);
	}
	open: string[] = []; // The calls it waits for.

	/** Gives it a user's turn; without `asks` only for it to know. */
	tell({ role, content }: Turn, asks: boolean) {
		if (this.open.length) {
			for (const { tool_use_id: id, content: said, is_error } of content) {
				const result = { isError: !!is_error, content: typeof said === "string" ? [{ type: "text", text: said }]
					: all(said).map((one) => one.type === "image" ? { type: "image", data: one.source.data, mimeType: one.source.media_type } : one) };
				const answer = this.calls.get(id);
				if (answer) answer(result);
				else this.results.set(id, result); // It asks for one after the other.
				this.calls.delete(id);
			}
			this.open = [];
			return;
		}
		// Neither a command of the program nor the name of a file that it should read: a line break before a "/" helps older ones, too.
		const plain = content.map((block) => block.type === "text" && /^\s*\//.test(str(block.text)) ? { ...block, text: `\n${block.text}` } : block);
		this.program.write({ type: role, message: { role, content: plain }, parent_tool_use_id: null, session_id: "",
			...(role === "user" ? { client_composed: true, ...(asks ? {} : { shouldQuery: false }) } : {}) });
	}

	wait(on: boolean) {
		this.busy = !on;
		this.last = Date.now();
		clearTimeout(this.rest);
		this.program.hold(!on);
		if (on) this.rest = setTimeout(() => this.program.end(), IDLE).unref();
	}
}

type Turn = { role: string; content: Block[] };

const byKey = (name: string) => new ModelError("key", `${name}: Claude Code is signed in with a key or another service, not with a Claude `
	+ "subscription, so it would be paid by use. Type claude in a terminal, then /login, and choose your Claude account.");

/** A call has the program's name for the tool in the program, and Arbor's in Arbor. */
const named = (turns: Turn[]): Turn[] => turns.map(({ role, content }) =>
	({ role, content: content.map((block) => block.type === "tool_use" ? { ...block, name: TOOL + block.name } : block) }));

/** The API wants one turn of each side after the other, results first. */
function joined(turns: Turn[]): Turn[] {
	const out: Turn[] = [];
	for (const { role, content } of turns) {
		if (out.at(-1)?.role === role) out.at(-1)!.content.push(...content);
		else out.push({ role, content: [...content] });
	}
	return out;
}

/** `find`: the program and its first arguments, or null. The tests have one of their own. */
export function plan(find: () => string[] | null = findClaude) {
	const chats = new Map<string, Chat>();
	const command = (name: string) => {
		const found = find();
		if (!found) throw new ModelError("refused", `${name}: Claude Code isn't on this computer, or Arbor doesn't find it. ${HOW}`);
		return found;
	};

	async function list({ provider: { name } }: Server, signal: AbortSignal): Promise<ModelInfo[]> {
		const program = command(name);
		const by = str((await signIn(program, signal))?.authMethod);
		if (by === "none") throw signedOut(name);
		if (by && by !== "claude.ai") throw byKey(name);
		const chat = new Chat(program, [], "", []);
		try {
			return modelsOf(all((await chat.begin(name, "", signal)).models));
		} finally {
			chat.program.end();
		}
	}

	async function send({ provider }: Server, request: ModelRequest, signal: AbortSignal, piece: (piece: Piece) => void): Promise<ModelAnswer> {
		const { name, id: of } = provider;
		const { model, tools, system, folder } = request;
		const out = new Out(piece);
		const by = `${of}/${model.id}`;
		const messages = await load(request.messages, model.takes, LIMITS);
		const level = nearest(request.thinking, model.thinking);
		const most = request.maxOutput || model.maxOutput;
		const turns = named(turnsOf({ ...request, messages }, by, new Print()));
		const prints = turns.map(printOf);
		const head = printOf([find(), model.id, level, most, tools, system, folder]);
		const key = `${of} ${request.session}`;
		let chat = chats.get(key);
		if (chat?.busy) chat = undefined;
		let rest = turns.slice(chat?.told.length);
		try {
			if (!chat?.goesOn(head, prints, rest)) {
				chat?.program.end();
				chat = new Chat(command(name), ["--model", model.id, ...(level === "default" ? [] : ["--effort", level])], head, tools, folder, most);
				await chat.begin(name, system, signal);
				rest = joined(turns);
				for (const turn of rest.slice(0, -1)) {
					chat.tell(turn, false);
					// It says that it has a user's turn. Without waiting the order would break.
					if (turn.role === "user") while (checked(name, await chat.program.next(signal, 60_000)).type !== "result");
				}
			}
			chat.wait(false);
			chat.tell(rest.at(-1)!, true);
			const isWhole = await read(chat.program, provider, out, signal);
			const answer = out.whole(of, model, null);
			if (!isWhole || !request.session) chat.program.end();
			else {
				chat.open = answer.calls.map(({ id }) => id);
				chat.told = [...prints, ...named([{ role: "assistant", content: answerOf(answer, by, new Print()) }]).map(printOf)];
				chat.wait(true);
				if (chats.get(key) !== chat) chats.get(key)?.program.end();
				chats.set(key, chat);
				const idle = [...chats].filter(([, one]) => !one.busy).sort(([, a], [, b]) => a.last - b.last);
				for (const [other, one] of idle.slice(0, Math.max(0, idle.length - MOST))) {
					one.program.end();
					chats.delete(other);
				}
			}
			return answer;
		} catch (error) {
			chat?.program.end();
			const { kind, message, wait } = signal.aborted ? new ModelError("stopped", "Stopped.")
				: error instanceof ModelError ? error : new ModelError("refused", `${name} couldn't be asked: ${error}`);
			throw new ModelError(kind, message, wait, out.begun, false, [], out.said.prompt || out.said.written ? out.usage(of, model) : null);
		}
	}

	return { list, send, close: () => void [...chats.values()].map(({ program }) => program.end()) };
}

function checked(name: string, line: Json): Json {
	if (line.type !== "system" || line.subtype !== "init") return line;
	// Its own tools would run past Arbor's questions.
	if (all(line.tools).some((tool) => !str(tool).startsWith(TOOL))) throw new ModelError("refused",
		`${name}: this Claude Code brings tools of its own that can't be turned off, so Arbor doesn't use it. Is there a newer Arbor?`);
	if (str(line.apiKeySource || "none") !== "none") throw byKey(name);
	return line;
}

/** Reads one answer; false when the program must not go on after it, as it would by itself. */
async function read(program: Program, { name, values }: Server["provider"], out: Out, signal: AbortSignal): Promise<boolean> {
	const reader = new Reader((event) => refusal(name, true, 0, {}, event), out);
	let [whole, failed, limit]: [boolean, Json, Json] = [false, null, null];
	for (;;) {
		const line = checked(name, await program.next(signal));
		if (line.type === "rate_limit_event") {
			limit = line.rate_limit_info;
			if (limit?.isUsingOverage && values[BEYOND] !== GO_ON) throw new ModelError("credit", `${name}: this is no longer in your plan, `
				+ `Claude bills it as extra usage. So Arbor stopped. To go on all the same, choose "${GO_ON}" under Providers in the settings.`);
		} else if (line.type === "stream_event" && !line.parent_tool_use_id) {
			const { event } = line;
			const block = event?.content_block;
			if (block?.type === "tool_use") block.name = str(block.name).replace(TOOL, "");
			whole = reader.read(event ?? {}) || whole;
			if (out.end === "length" || out.end === "refused") return false;
			if (whole && out.calls.length) return true;
		} else if (line.type === "assistant" && line.error) failed = line;
		else if (line.type === "result") {
			if (whole && !failed) return true;
			throw failure(name, failed, line, limit);
		}
	}
}

function failure(name: string, line: Json, result: Json, limit: Json): ModelError {
	const code = str(line?.error);
	const said = all(line?.message?.content).map(({ text }) => str(text)).join(" ").trim() || str(result.result) || all(result.errors).join(" ");
	const status = num(result.api_error_status);
	if (code === "authentication_failed" || status === 401) return signedOut(name);
	if (limit?.status === "rejected" || limit?.errorCode === "credits_required") {
		const at = num(limit.resetsAt) * (num(limit.resetsAt) < 1e11 ? 1000 : 1);
		const when = at ? ` until ${new Date(at).toLocaleString([], { weekday: "long", hour: "2-digit", minute: "2-digit" })}` : "";
		return new ModelError("credit", `${name}: your plan's limit is reached${when}. Choose another model until then, or wait. ${said}`.trim());
	}
	const { kind, message, wait } = refusal(name, true, status, {}, { error: { type: code, message: said } });
	return new ModelError(result.terminal_reason === "prompt_too_long" ? "tooLong" : kind, message, wait);
}

function modelsOf(list: Json[]): ModelInfo[] {
	const found = new Map<string, ModelInfo>();
	// The "default" one is one of the others.
	for (const one of [...list].sort((a, b) => Number(a?.value === "default") - Number(b?.value === "default"))) {
		const long = /\[1m\]$/i.test(str(one?.value)) ? "[1m]" : "";
		const id = (str(one?.resolvedModel) || str(one?.value)).replace(/\[1m\]$/i, "") + long;
		if (!id || id === long || found.has(id)) continue;
		const levels = all(one.supportedEffortLevels);
		const [first] = str(one.description).split(" · "); // "Opus 5.6", where the name is only "Opus".
		const name = str(one.displayName) || id;
		const isBeyond = /usage credits|extra usage|\$\d/i.test(str(one.description));
		const model: ModelInfo = {
			id, name: `${first.startsWith(name) ? first : name}${isBeyond ? " (billed beside your plan)" : ""}`, context: 0, maxOutput: 0, takes: ["image", "pdf"],
			tools: true, thinking: (["low", "medium", "high", "max"] as Thinking[]).filter((level) => levels.includes(level)), price: null,
		};
		complete("anthropic", model);
		model.price = null; // The plan's.
		if (!long && (claudeOf(id)?.version ?? 0) < 500) model.context = 200_000;
		found.set(id, model);
	}
	return [...found.values()];
}
