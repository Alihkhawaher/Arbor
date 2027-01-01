/** OpenAI's Codex as the tests have it: made up, so that no account, no server and no real program is anywhere near. */

import { madeUp } from "./claude";

/** Speaks as `codex app-server` does. It writes down how it was started and every line that it gets, and answers by the last words. */
const FAKE = String.raw`
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const [log, ...args] = process.argv.slice(2);
const how = JSON.parse(readFileSync(log + ".how", "utf8"));
const note = (what) => appendFileSync(log, JSON.stringify({ pid: process.pid, ...what }) + "\n");
note({ args, env: process.env, cwd: process.cwd() });
// Who is signed in: on this computer, or in a folder of its own, where its sign-in puts a file.
const home = process.env.CODEX_HOME;
const own = how.login && home ? home + "/signed" : "";
const account = () => own ? existsSync(own) ? { type: "chatgpt", planType: "plus", email: readFileSync(own, "utf8") } : null : how.account === undefined ? { type: "chatgpt", planType: "plus" } : how.account;
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
const waits = new Map();
let [count, turns, seen, tools] = [0, 0, 0, []];
async function answer(word) {
	const turnId = "turn" + turns;
	const tell = (method, params) => say({ method, params: { threadId: "t1", turnId, ...params } });
	const over = (status, error = null) => say({ method: "turn/completed", params: { threadId: "t1", turn: { id: turnId, status, error } } });
	const failed = how.fails?.[word];
	if (failed) {
		if (failed.limits) say({ method: "account/rateLimits/updated", params: { rateLimits: failed.limits } });
		tell("error", { error: failed, willRetry: false });
		return over("failed", failed);
	}
	if (word === "die") { console.error("it burns"); process.exit(3); }
	if (word === "again") tell("error", { error: { message: "Reconnecting... 1/5", codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } } }, willRetry: true });
	if (word === "shorten") tell("item/started", { item: { type: "contextCompaction", id: "c1" } });
	if (word === "beyond") say({ method: "account/rateLimits/updated", params: { rateLimits: { primary: { usedPercent: 100 }, credits: { hasCredits: true, unlimited: false } } } });
	tell("item/started", { item: { type: "reasoning", id: "r1" } });
	if (word === "forever") return;
	tell("item/reasoning/summaryTextDelta", { itemId: "r1", delta: "Hm." });
	const calls = Number(/^call (\d)/m.exec(word)?.[1] ?? 0);
	tell("item/agentMessage/delta", { itemId: "m1", delta: calls ? "I look." : "Turn " + turns + " of " });
	if (!calls) tell("item/agentMessage/delta", { itemId: "m1", delta: process.pid + "." });
	const results = [];
	for (let at = 0; at < calls; at++) {
		const call = { type: "function_call", call_id: "call_" + ++count, name: how.tool ?? tools[0].name, arguments: JSON.stringify(how.input ?? { path: "p" + at }) };
		tell("rawResponseItem/completed", { item: call });
		results.push(new Promise((done) => {
			waits.set("s" + count, done);
			say({ id: "s" + count, method: "item/tool/call", params: { threadId: "t1", turnId, callId: call.call_id, tool: call.name, arguments: JSON.parse(call.arguments) } });
		}));
	}
	tell("rawResponse/completed", { usage: { inputTokens: 95, cachedInputTokens: 90, outputTokens: 7, reasoningOutputTokens: 3 } });
	if (!calls) return over("completed");
	await Promise.all(results);
	await answer("");
}
createInterface({ input: process.stdin }).on("line", async (text) => {
	const line = JSON.parse(text);
	note({ line });
	const { id, method, params } = line;
	const reply = (result) => say({ id, result });
	if (!method) return waits.get(id)(line.result);
	if (method === "initialize") reply({ userAgent: "arbor/" + (how.version ?? "0.180.0") + " (Made up; x86_64)" });
	else if (method === "account/read") reply({ account: account(), requiresOpenaiAuth: true });
	else if (method === "account/logout") reply((rmSync(own), {}));
	else if (method === "account/login/cancel") reply({ status: "canceled" });
	else if (method === "account/login/start") {
		const { as, does, page } = how.login;
		reply({ type: "chatgpt", loginId: "login1", authUrl: page ?? "https://auth.openai.com/oauth/authorize?state=made-up-state" });
		if (does === "never") return;
		if (does !== "refused") writeFileSync(own, as);
		setTimeout(() => say({ method: "account/login/completed", params: { loginId: "login1", success: does !== "refused", error: null } }), 100);
	}
	else if (method === "model/list") reply({ data: how.models ?? [], nextCursor: null });
	else if (method === "thread/start") {
		tools = params.dynamicTools;
		reply({ thread: { id: "t1" }, ...(how.own ? {} : { isolatedDynamicTools: true }) });
	} else if (method === "thread/inject_items") {
		for (const item of params.items) say({ method: "rawResponseItem/completed", params: { threadId: "t1", turnId: "told", item } });
		reply({});
	} else if (method === "turn/start") {
		reply({ turn: { id: "turn" + ++turns, status: "inProgress" } });
		await answer(params.input.map((one) => one.text ?? "").join(" ").trim());
	}
}).on("close", () => process.exit(0));
`;
/** `how`: its version, account, models, whether it keeps tools of its own, and which words fail. */
export const madeUpCodex = (folder: string, how: object = {}) => madeUp(FAKE, folder, how);
