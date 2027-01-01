/** Claude with the user's own subscription, by Claude Code (`chats.ts` says how). */

import { ModelError, type ModelInfo, type Provider, type Thinking } from "../api";
import type { Out } from "./answer";
import { byProgram, Chat, isOlder, type Start, type Turn, until } from "./chats";
import { all, type Json, num, parse, str } from "./common";
import { refusal } from "./fail";
import { complete } from "./families";
import type { Limits } from "./files";
import { type Block, claudeOf, Reader } from "./messages";
import { environment, type Find, findClaude, logIn, ofApp, saidTo, signedOutHere, typed } from "./program";
import { BEYOND, GO_ON } from "./table";

const OLDEST = "2.1.355"; // The one that this was made with.
const TOOL = "mcp__arbor__"; // Before each tool's name, as the program names the tools of a server.
const HOW = "It looks in the PATH, where the installers put it, and on Windows in the folder of the Claude app. Install it as https://code.claude.com/docs/en/setup says, type claude in a terminal and sign in there. Then try again here.";
const ARGS = [
	"-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
	"--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands",
	"--allowedTools", "mcp__arbor", "--thinking-display", "summarized", "--settings", '{"crossSessionInbound":"refuse"}',
	"--mcp-config", '{"mcpServers":{"arbor":{"type":"sdk","name":"arbor"}}}',
];

const LIMITS: Limits = { all: 15_000_000, picture: 7_500_000, side: 8000, count: 100, few: 20, fewSide: 2000 };

const tooOld = (name: string, command: string[]) => new ModelError("refused",
	`${name}: this Claude Code is too old for Arbor. ${typed(command, "claude update", "Update the Claude app")}, then try again. ${OLDEST} or newer is needed.`);
/** Its sign-in, as it tells it; null when that can't be read. */
const statusOf = async (command: string[], signal: AbortSignal, home?: string): Promise<Json> => parse(await saidTo(command, ["auth", "status"], signal, home)) ?? null;
const signedOut = (name: string, command: string[], home?: string) => home ? signedOutHere(name) : new ModelError("key", `${name}: Claude Code isn't signed in${ofApp(command) ? ", even if the Claude app is" : ""}. `
	+ `${typed(command, "claude auth login")} and sign in with your Claude account. Arbor never sees that sign-in.`);

class ClaudeChat extends Chat {
	constructor(private readonly command: string[], private readonly provider: Provider, private readonly start: Start | null, home?: string) {
		const { model, level = "default", folder = "", most = 0 } = start ?? {};
		super("Claude Code", command, [...ARGS, ...(model ? ["--model", model.id] : []), ...(level === "default" ? [] : ["--effort", level])],
			folder, environment(most, home));
	}

	protected heard(line: Json) {
		if (line.type === "control_response") return this.asked.get(line.response?.request_id)?.(line.response);
		if (line.type !== "control_request") return true;
		const { request_id, request } = line;
		const reply = (response: Json) => this.write({ type: "control_response", response: { request_id, ...response } });
		if (request?.subtype !== "mcp_message") return reply({ subtype: "error", error: "Arbor doesn't do this." });
		const { id, method, params } = request.message ?? {};
		const say = (said: Json) => reply({ subtype: "success", response: { mcp_response: { jsonrpc: "2.0", ...(id === undefined ? {} : { id }), ...said } } });
		if (id === undefined || !method) say({ result: {} });
		else if (method === "initialize") say({ result: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} },
			serverInfo: { name: "arbor", version: "1" } } });
		else if (method === "tools/list") say({ result: { tools: this.start?.tools.map(({ name, about, schema }) =>
			({ name, description: about, inputSchema: schema, _meta: { "anthropic/maxResultSizeChars": 500_000 } })) } });
		else if (method === "tools/call") this.wants(str(params?._meta?.["claudecode/toolUseId"]), (result) => say({ result }));
		else say({ error: { code: -32601, message: "Arbor doesn't know this." } });
	}

	protected stop() {
		this.write({ type: "control_request", request_id: "end", request: { subtype: "interrupt" } });
	}

	/** Its first words: who is signed in, and which models there are. */
	async begin(start: Start | null, signal: AbortSignal): Promise<Json> {
		const { name } = this.provider;
		const by = start ? "" : str((await statusOf(this.command, signal, this.home))?.authMethod);
		if (by === "none") throw signedOut(name, this.command, this.home);
		if (by && by !== "claude.ai") throw byKey(name, this.command);
		// With none it would have the program's own.
		const { subtype, error, response: said } = await this.question((id) => ({ type: "control_request", request_id: id,
			request: { subtype: "initialize", systemPrompt: start?.system || "Do what the user asks." } }), signal);
		if (subtype !== "success" || !said) throw new ModelError("refused", `Claude Code refused to begin: ${str(error)}`);
		if (isOlder(str(said.claude_code_version) || "0", OLDEST)) throw tooOld(name, this.command);
		const { apiKeySource = "none", apiProvider = "firstParty" } = said.account ?? {};
		this.account = str(said.account?.email);
		if (apiKeySource !== "none" || apiProvider !== "firstParty") throw byKey(name, this.command);
		return said;
	}

	async tellAll(turns: Turn[], signal: AbortSignal) {
		for (const { role, content } of turns.slice(0, -1)) {
			this.tell(role, content, false);
			// It says that it has a user's turn. Without waiting the order would break.
			if (role === "user") while (this.checked(await this.next(signal, 60_000)).type !== "result");
		}
		await this.ask(turns.at(-1)!.content);
	}

	ask = async (content: Block[]) => this.tell("user", content, true);

	/** Without `asks` only for it to know. */
	private tell(role: string, content: Block[], asks: boolean) {
		// Neither a command of the program nor the name of a file that it should read: a line break before a "/" helps older ones, too.
		const plain = content.map((block) => block.type === "text" && /^\s*\//.test(str(block.text)) ? { ...block, text: `\n${block.text}` } : block);
		this.write({ type: role, message: { role, content: plain }, parent_tool_use_id: null, session_id: "",
			...(role === "user" ? { client_composed: true, ...(asks ? {} : { shouldQuery: false }) } : {}) });
	}

	protected resultOf(content: Block[], isError: boolean): Json {
		return { isError, content: content.map((one) => one.type === "image"
			? { type: "image", data: one.source.data, mimeType: one.source.media_type } : one) };
	}

	private checked(line: Json): Json {
		const { name } = this.provider;
		if (line.type !== "system" || line.subtype !== "init") return line;
		// Its own tools would run past Arbor's questions.
		if (all(line.tools).some((tool) => !str(tool).startsWith(TOOL))) throw new ModelError("refused",
			`${name}: this Claude Code brings tools of its own that can't be turned off, so Arbor doesn't use it. Is there a newer Arbor?`);
		if (str(line.apiKeySource || "none") !== "none") throw byKey(name, this.command);
		return line;
	}

	async read(out: Out, signal: AbortSignal): Promise<boolean> {
		const { name, values } = this.provider;
		const reader = new Reader((event) => refusal(name, true, 0, {}, event), out);
		let [whole, failed, limit]: [boolean, Json, Json] = [false, null, null];
		for (;;) {
			const line = this.checked(await this.next(signal));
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
				throw failure(name, this.command, failed, line, limit, this.home);
			}
		}
	}
}

const byKey = (name: string, command: string[]) => new ModelError("key", `${name}: Claude Code is signed in with a key or another service, not with a Claude `
	+ `subscription, so it would be paid by use. ${typed(command, "claude auth login")} and choose your Claude account.`);

/** `find`: the tests have a program of their own. */
export const plan = (find: Find = findClaude, homeOf: Parameters<typeof byProgram>[1] = () => undefined) => byProgram({
	find, limits: LIMITS, tool: TOOL, missing: `Claude Code isn't on this computer, or Arbor doesn't find it. ${HOW}`,
	account: (command, signal, home) => statusOf(command, signal, home).then((said) => said?.authMethod === "claude.ai" ? str(said.email) : null),
	hosts: ["claude.ai", "claude.com", "anthropic.com"], signOut: (command, signal, home) => saidTo(command, ["auth", "logout"], signal, home),
	async signIn(command, home, signal, open, at) {
		if (isOlder(/\d[\w.-]*/.exec(await saidTo(command, ["--version"], signal, home))?.[0] ?? "0", OLDEST)) throw tooOld("Claude", command);
		await logIn(command, home, signal, open, at);
	},
	open: (command, provider, start, home) => new ClaudeChat(command, provider, start, home), models: (told) => modelsOf(all(told.models)),
}, homeOf);

function failure(name: string, command: string[], line: Json, result: Json, limit: Json, home?: string): ModelError {
	const code = str(line?.error);
	const said = all(line?.message?.content).map(({ text }) => str(text)).join(" ").trim() || str(result.result) || all(result.errors).join(" ");
	const status = num(result.api_error_status);
	if (code === "authentication_failed" || status === 401) return signedOut(name, command, home);
	if (limit?.status === "rejected" || limit?.errorCode === "credits_required") {
		return new ModelError("credit", `${name}: your plan's limit is reached${until(num(limit.resetsAt))}. Choose another model until then, or wait. ${said}`.trim());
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
