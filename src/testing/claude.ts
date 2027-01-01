/** Claude Code as the tests have it: made up, so that no account, no server and no real program is anywhere near. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A made-up program that speaks as Claude Code does. It writes down how it was started and every line that it gets, and answers by the
 * words of the last message.
 */
const FAKE = String.raw`
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const [log, ...args] = process.argv.slice(2);
const how = JSON.parse(readFileSync(log + ".how", "utf8"));
const note = (what) => appendFileSync(log, JSON.stringify({ pid: process.pid, ...what }) + "\n");
note({ args, env: process.env, cwd: process.cwd() });
// Who is signed in: on this computer, or in a folder of its own, where its sign-in puts a file.
const home = process.env.CLAUDE_CONFIG_DIR;
const own = how.login && home ? home + "/signed" : "";
const email = own ? existsSync(own) ? readFileSync(own, "utf8") : undefined : how.email;
const auth = own && email === undefined ? "none" : how.auth;
if (args[0] === "--version") { console.log((how.version ?? "2.1.355") + " (Made up)"); process.exit(0); }
if (args[1] === "logout") { rmSync(own); process.exit(0); }
if (args[1] === "status") { console.log(JSON.stringify({ authMethod: auth ?? "claude.ai", email })); process.exit(auth === "none" ? 1 : 0); }
if (args[1] === "login") {
	const { as, does, page, browser } = how.login;
	if (browser) note({ browser: spawn(process.execPath, [browser], { detached: true, stdio: ["ignore", "inherit", "inherit"] }).pid }); // Detached, as else Windows ends it with any end of the program. It holds what that writes to.
	const end = (well) => { if (well) writeFileSync(own, as); process.exit(well ? 0 : 1); };
	console.log("Opening browser to sign in\u2026\nIf the browser didn't open, visit: \x1b[4m" + (page ?? "https://claude.ai/oauth/authorize?state=made-up-state") + "\x1b[0m\n");
	process.stdout.write("Paste code here if prompted > ");
	if (does === "code") createInterface({ input: process.stdin }).on("line", (line) => end(line === "good-code"));
	else if (does === "never") setInterval(() => {}, 1000);
	else setTimeout(() => end(does !== "refused"), 100);
	await new Promise(() => {});
}
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
const waits = new Map();
let count = 0;
const mcp = (message) => new Promise((done) => {
	const request_id = "r" + ++count;
	waits.set(request_id, done);
	say({ type: "control_request", request_id, request: { subtype: "mcp_message", server_name: "arbor", message: { jsonrpc: "2.0", ...message } } });
});
const event = (event) => say({ type: "stream_event", parent_tool_use_id: null, event });
let seen = [];
let number = 0;
async function answer(tools) {
	const last = seen.at(-1).content;
	const word = (typeof last === "string" ? last : last.map((one) => one.text ?? "").join(" ")).trim();
	say({ type: "system", subtype: "init", tools: [...tools.map(({ name }) => "mcp__arbor__" + name), ...(how.own ?? [])], apiKeySource: "none" });
	const failed = auth === "none" ? { error: "authentication_failed", text: "Not logged in" } : how.fails?.[word];
	if (failed) {
		if (failed.limit) say({ type: "rate_limit_event", rate_limit_info: failed.limit });
		say({ type: "assistant", error: failed.error, message: { content: [{ type: "text", text: failed.text }] } });
		return say({ type: "result", subtype: "success", is_error: true, api_error_status: failed.status ?? null, terminal_reason: failed.reason, result: failed.text });
	}
	if (word === "die") { console.error("it burns"); process.exit(3); }
	if (word === "beyond") say({ type: "rate_limit_event", rate_limit_info: { status: "allowed", isUsingOverage: true } });
	event({ type: "message_start", message: { usage: { input_tokens: 5, cache_read_input_tokens: 90 } } });
	if (word === "forever") return;
	event({ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } });
	event({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Hm." } });
	const calls = /^call (\d)/m.exec(word)?.[1] ?? 0;
	const content = [{ type: "text", text: calls ? "I look." : "Turn " + seen.length + " of " + process.pid + "." }];
	event({ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } });
	event({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: content[0].text } });
	for (let at = 0; at < calls; at++) {
		const call = { type: "tool_use", id: "toolu_" + process.pid + "_" + ++number, name: "mcp__arbor__" + (how.tool?.name ?? "look"), input: how.tool?.input ?? { path: "p" + at } };
		content.push(call);
		event({ type: "content_block_start", index: 2 + at, content_block: { ...call, input: {} } });
		event({ type: "content_block_delta", index: 2 + at, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.input) } });
	}
	event({ type: "message_delta", delta: { stop_reason: word === "long" ? "max_tokens" : calls ? "tool_use" : "end_turn" }, usage: { output_tokens: 7 } });
	event({ type: "message_stop" });
	say({ type: "assistant", message: { content } });
	seen.push({ role: "assistant", content });
	if (word === "long") return void setTimeout(() => (note({ went: "on" }), event({ type: "message_start", message: {} })), 100);
	if (!calls) return say({ type: "result", subtype: "success", is_error: false, result: "" });
	const results = [];
	for (const { id, input } of content.slice(1)) {
		const said = await mcp({ id: ++count, method: "tools/call", params: { name: how.tool?.name ?? "look", arguments: input, _meta: { "claudecode/toolUseId": id } } });
		note({ result: said.result, of: id });
		results.push({ type: "tool_result", tool_use_id: id, content: said.result.content });
	}
	seen.push({ role: "user", content: results });
	await answer(tools);
}
let tools = [];
createInterface({ input: process.stdin }).on("line", async (text) => {
	const line = JSON.parse(text);
	note({ line });
	if (line.type === "control_response") return waits.get(line.response.request_id)(line.response.response.mcp_response);
	if (line.type === "control_request") {
		if (line.request.subtype !== "initialize") return;
		await mcp({ id: 0, method: "initialize", params: { protocolVersion: "2025-11-25" } });
		await mcp({ method: "notifications/initialized" });
		tools = (await mcp({ id: 1, method: "tools/list" })).result.tools;
		return say({ type: "control_response", response: { subtype: "success", request_id: line.request_id, response: {
			claude_code_version: how.version ?? "2.1.355", account: { subscriptionType: "max", email, ...how.account }, models: how.models ?? [] } } });
	}
	seen.push(line.message);
	if (line.type === "assistant") return;
	if (line.shouldQuery === false) return say({ type: "result", subtype: "success", num_turns: 0 });
	await answer(tools);
}).on("close", () => process.exit(0));
`;
/** `how`: its version, account, mail address, what comes of a sign-in (`login`), models, its own tools, and which words fail. `heard`: how it was started, and each line that it got. */
export const madeUpClaude = (folder: string, how: object = {}) => madeUp(FAKE, folder, how);

export function madeUp(program: string, folder: string, how: object) {
	mkdirSync(folder, { recursive: true });
	const [file, log] = [join(folder, "program.mjs"), join(folder, "log")];
	writeFileSync(file, program);
	writeFileSync(`${log}.how`, JSON.stringify(how));
	return {
		command: [process.execPath, file, log],
		become: (now: object) => writeFileSync(`${log}.how`, JSON.stringify(now)), // For those that start from now on.
		heard: (): any[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
	};
}
