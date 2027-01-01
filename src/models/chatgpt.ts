/** ChatGPT with the user's own subscription, by OpenAI's Codex (`chats.ts` says how). It speaks as `codex app-server` does. */

import { ModelError, type ModelInfo, type Provider } from "../api";
import type { Out } from "./answer";
import { byProgram, Chat, isOlder, type Start, type Turn, until } from "./chats";
import { all, isObject, type Json, num, str } from "./common";
import { refusal } from "./fail";
import { complete } from "./families";
import type { Block } from "./messages";
import { codexEnvironment, type Find, findCodex, signedOutHere, typed } from "./program";
import { BEYOND, GO_ON, levelsOf, lineOf, thinkingFor } from "./table";

const OLDEST = "0.180.0"; // The one that this was made with.
const CONTEXT = 272_000; // It doesn't say how much a model holds for a plan: this is the least of those that it names.
const ARGS = ["app-server", ...[
	'model_provider="openai"', "check_for_update_on_startup=false", "analytics.enabled=false",
	"model_auto_compact_token_limit=100000000", "tool_output_token_limit=1000000", // Arbor shortens both by itself.
].flatMap((setting) => ["-c", setting])];

const ITSELF: Provider = { id: "", name: "ChatGPT", known: "chatgpt-plan", values: {}, secrets: [] }; // For what no provider asks.
const signedOut = (name: string, command: string[], home?: string) => home ? signedOutHere(name) : new ModelError("key",
	`${name}: Codex isn't signed in. ${typed(command, "codex login")} and sign in with ChatGPT. Arbor never sees that sign-in.`);
const tooLong = (name: string) => new ModelError("tooLong", `${name}: the conversation is too long for this model.`);
const urlOf = ({ source }: Block) => `data:${source.media_type};base64,${source.data}`;

/** A turn as the items of OpenAI's API, for a program that doesn't know it. A user's words come after the results, a model's before its calls. */
function itemsOf({ role, content }: Turn): Json[] {
	const part = (type: string) => (block: Block) => block.type === "image" ? { type: "input_image", image_url: urlOf(block) } : { type, text: str(block.text) };
	const words = content.filter(({ type }) => !type.startsWith("tool_")).map(part(role === "user" ? "input_text" : "output_text"));
	const others = content.filter(({ type }) => type.startsWith("tool_")).map(({ type, id, name, input, tool_use_id, content: said }) => type === "tool_use"
		? { type: "function_call", call_id: id, name, arguments: JSON.stringify(input) }
		: { type: "function_call_output", call_id: tool_use_id, output: typeof said === "string" ? said : all(said).map(part("input_text")) });
	const message = words.length ? [{ type: "message", role, content: words }] : [];
	return role === "user" ? [...others, ...message] : [...message, ...others];
}

class CodexChat extends Chat {
	private at: Json = null; // The thread and the turn that runs.
	private effort: string | undefined;
	private login = ""; // The sign-in that the user is at.
	private limits: Json = {}; // How much of the plan is used, as far as it said.

	constructor(private readonly command: string[], private readonly provider: Provider, folder = "", home?: string) {
		super("Codex", command, ARGS, folder, codexEnvironment(home));
	}

	protected heard({ id, method, params, result, error }: Json) {
		if (!method) return this.asked.get(id)?.({ result, error });
		if (id === undefined) return true;
		if (method === "item/tool/call") return this.wants(str(params?.callId), (said) => this.write({ id, result: said }));
		this.write({ id, error: { code: -32601, message: "Arbor doesn't do this." } });
	}

	private async call(method: string, params: Json, signal: AbortSignal): Promise<Json> {
		const { result, error } = await this.question((id) => ({ id, method, params }), signal);
		if (error) throw new ModelError("refused", `Codex refused this: ${str(error.message)}`);
		return result ?? {};
	}

	protected stop() {
		if (this.login) this.write({ id: "cancel", method: "account/login/cancel", params: { loginId: this.login } });
		if (this.at?.turnId) this.write({ id: "end", method: "turn/interrupt", params: this.at });
	}

	/** Its first words. */
	private async hello(signal: AbortSignal) {
		const { name } = this.provider;
		const { userAgent } = await this.call("initialize",
			{ clientInfo: { name: "arbor", title: "Arbor", version: "1" }, capabilities: { experimentalApi: true } }, signal);
		if (isOlder(/\/(\d[\w.-]*)/.exec(str(userAgent))?.[1] ?? "0", OLDEST)) throw new ModelError("refused",
			`${name}: this Codex is too old for Arbor. ${typed(this.command, "codex update", "Update the Codex app")}, then try again. ${OLDEST} or newer is needed.`);
		this.write({ method: "initialized" });
	}

	/** Has the user sign in, and waits for it. */
	async signIn(open: (page: string) => void, signal: AbortSignal) {
		await this.hello(signal);
		const { loginId, authUrl } = await this.call("account/login/start", { type: "chatgpt" }, signal);
		this.login = str(loginId);
		const { protocol, username, hostname } = new URL(URL.canParse(str(authUrl)) ? authUrl : "about:blank");
		if (protocol !== "https:" || username || !/(^|\.)(openai|chatgpt)\.com$/.test(hostname)) throw new ModelError("refused", "Codex gave a page for the sign-in that isn't OpenAI's, so Arbor didn't open it.");
		open(authUrl);
		for (;;) {
			const { method, params } = await this.next(signal);
			if (method !== "account/login/completed" || params?.loginId !== loginId) continue;
			this.login = "";
			return; // Whether it went well is asked afterwards.
		}
	}

	async signOut(signal: AbortSignal) {
		await this.hello(signal);
		await this.call("account/logout", undefined, signal);
	}

	/** Who is signed in. */
	async meet(signal: AbortSignal) {
		const { name } = this.provider;
		await this.hello(signal);
		const { account } = await this.call("account/read", {}, signal);
		if (!account) throw signedOut(name, this.command, this.home);
		if (account.type !== "chatgpt") throw new ModelError("key", `${name}: Codex is signed in with a key or another service, not with ChatGPT, `
			+ `so it would be paid by use. ${typed(this.command, "codex logout")}, then the same with login, and choose ChatGPT.`);
		this.account = str(account.email);
	}

	async begin(start: Start | null, signal: AbortSignal) {
		const { name } = this.provider;
		await this.meet(signal);
		if (!start) return this.call("model/list", { limit: 100 }, signal);
		const { model, level, tools, system, folder } = start;
		this.effort = thinkingFor(lineOf(this.provider)!, model, level as "low").reasoning?.effort;
		const { thread, isolatedDynamicTools } = await this.call("thread/start", {
			model: model.id, modelProvider: "openai", ...(folder ? { cwd: folder } : {}), ephemeral: true,
			approvalPolicy: "never", sandbox: "read-only", // For whatever might run all the same.
			// Neither tools of its own, nor hooks, MCP servers or rules of the user's Codex. With an empty text it would have its own words.
			isolatedDynamicTools: true, environments: [], baseInstructions: system || "Do what the user asks.", developerInstructions: "",
			dynamicTools: tools.map(({ name, about, schema }) => ({ type: "function", name, description: about, inputSchema: schema })),
			experimentalRawEvents: true, // They say when an answer is whole, though its calls still wait.
		}, signal);
		// Its own tools would run past Arbor's questions.
		if (isolatedDynamicTools !== true) throw new ModelError("refused",
			`${name}: this Codex doesn't say that its own tools are off, so Arbor doesn't use it. Is there a newer Arbor?`);
		this.at = { threadId: str(thread?.id) };
	}

	async tellAll(turns: Turn[], signal: AbortSignal) {
		const { content } = turns.at(-1)!;
		const asks = !content.some(({ type }) => type === "tool_result"); // Results can only be told, not asked with.
		const items = (asks ? turns.slice(0, -1) : turns).flatMap(itemsOf);
		if (items.length) await this.call("thread/inject_items", { ...this.at, items }, signal);
		await this.ask(asks ? content : [], signal);
	}

	async ask(content: Block[], signal: AbortSignal) {
		const { turn } = await this.call("turn/start", {
			threadId: this.at.threadId, summary: "auto", ...(this.effort ? { effort: this.effort } : {}),
			input: content.map((block) => block.type === "image" ? { type: "image", url: urlOf(block) }
				: { type: "text", text: str(block.text), text_elements: [] }),
		}, signal);
		this.at.turnId = str(turn?.id);
	}

	protected resultOf(content: Block[], isError: boolean): Json {
		return { success: !isError, contentItems: content.map((block) => block.type === "image"
			? { type: "inputImage", imageUrl: urlOf(block) } : { type: "inputText", text: str(block.text) }) };
	}

	async read(out: Out, signal: AbortSignal): Promise<boolean> {
		const { name, values } = this.provider;
		let item = "";
		for (;;) {
			const { method, params = {} } = await this.next(signal);
			if (params.turnId && params.turnId !== this.at.turnId) continue; // Such as the calls that it was told of.
			if (method === "item/agentMessage/delta") {
				out.say((item && item !== params.itemId ? "\n\n" : "") + str(params.delta));
				item = params.itemId;
			} else if (method === "item/reasoning/summaryPartAdded") out.think(out.thinking.length ? "\n\n" : "");
			else if (method === "item/reasoning/summaryTextDelta") out.think(str(params.delta));
			else if (method === "item/started") {
				if (params.item?.type === "reasoning") out.thinks();
				if (params.item?.type === "contextCompaction") throw tooLong(name); // Shortening is Arbor's.
			} else if (method === "rawResponseItem/completed" && params.item?.type === "function_call") {
				out.args(out.call(str(params.item.call_id), str(params.item.name)), str(params.item.arguments));
			} else if (method === "rawResponse/completed") {
				const { inputTokens, cachedInputTokens, cacheWriteInputTokens, outputTokens, reasoningOutputTokens } = params.usage ?? {};
				out.count({ prompt: num(inputTokens), cached: num(cachedInputTokens), stored: num(cacheWriteInputTokens),
					written: num(outputTokens), hidden: out.thinking.length ? 0 : num(reasoningOutputTokens) });
				if (out.calls.length) return true;
			} else if (method === "account/rateLimits/updated") {
				// It leaves out what hasn't changed.
				for (const [key, value] of Object.entries(params.rateLimits ?? {})) if (value !== null) this.limits[key] = value;
				if (this.full() && this.limits.credits?.hasCredits && !this.limits.credits.unlimited && values[BEYOND] !== GO_ON) throw new ModelError("credit",
					`${name}: your plan's limit is reached, from here on ChatGPT takes your credits. So Arbor stopped. `
						+ `To go on all the same, choose "${GO_ON}" under Providers in the settings.`);
			} else if (method === "error") {
				// It tries again by itself, also over another way to the server. After words of the answer they would come twice.
				if (!params.willRetry || out.begun) throw this.failure(params.error);
			} else if (method === "turn/completed") {
				if (params.turn?.status !== "completed") throw this.failure(params.turn?.error);
				delete this.at.turnId;
				return true;
			}
		}
	}

	/** The part of the plan that is used up. */
	private full = (): Json => [this.limits.secondary, this.limits.primary].find((one) => num(one?.usedPercent) >= 100);

	private failure(error: Json): ModelError {
		const [{ name }, info] = [this.provider, error?.codexErrorInfo];
		const [[code, more]] = Object.entries<Json>(isObject(info) ? info : { [str(info)]: null });
		const status = num(more?.httpStatusCode);
		if (code === "unauthorized" || status === 401) return signedOut(name, this.command, this.home);
		if (/^(usageLimit|sessionBudget|\w+SpendLimit)Exceeded$/.test(code)) return new ModelError("credit",
			`${name}: your plan's limit is reached${until(num(this.full()?.resetsAt))}. Choose another model until then, or wait. ${str(error.message)}`.trim());
		if (code === "contextWindowExceeded") return tooLong(name);
		// Whatever isn't named here would be refused again.
		const passes = more || !error || /^(server|rateLimit|internal|flex|policyCapacity)/.test(code);
		return refusal(name, true, status, {}, { error: { type: passes ? "" : "invalid_request", message: str(error?.message) } });
	}
}

/** `find`: the tests have a program of their own. */
export const chatgpt = (find: Find = findCodex, homeOf: Parameters<typeof byProgram>[1] = () => undefined) => byProgram({
	find, tool: "", missing: "Codex isn't on this computer, or Arbor doesn't find it. It looks in the PATH, where the installers put it, and on Windows in the folder of the Codex app. Install it as "
		+ "https://developers.openai.com/codex/cli says, type codex in a terminal and sign in there with ChatGPT. Then try again here.",
	limits: { all: 15_000_000, picture: Infinity, side: Infinity, count: Infinity, few: Infinity, fewSide: Infinity },
	account: (command, signal, home) => once(command, home, (chat) => chat.meet(signal).then(() => chat.account)),
	signIn: (command, home, signal, open) => once(command, home, (chat) => chat.signIn(open, signal)),
	signOut: (command, signal, home) => once(command, home, (chat) => chat.signOut(signal)),
	open: (command, provider, start, home) => new CodexChat(command, provider, start?.folder, home), models: ({ data }, provider) => modelsOf(provider, all(data)),
}, homeOf);

/** A program for one thing, outside of any chat. */
function once<T>(command: string[], home: string | undefined, work: (chat: CodexChat) => Promise<T>): Promise<T> {
	const chat = new CodexChat(command, ITSELF, "", home);
	return work(chat).finally(() => chat.end());
}

const modelsOf = (provider: Provider, list: Json[]): ModelInfo[] => list.filter((one) => str(one?.model) && !one.hidden).map((one) => {
	const id = str(one.model);
	const told = all(one.supportedReasoningEfforts).map(({ reasoningEffort }) => str(reasoningEffort));
	const model: ModelInfo = { id, name: str(one.displayName) || id, context: CONTEXT, maxOutput: 0, tools: true, price: null,
		takes: [], ...levelsOf(lineOf(provider)!, id, told) };
	complete("openai", model);
	return { ...model, takes: all(one.inputModalities).includes("image") ? ["image"] : [], price: null }; // The price is the plan's.
});
