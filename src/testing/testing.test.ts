import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ModelError, type ModelRequest, type Piece } from "../api";
import { MODEL, madeUpContext, madeUpHost, madeUpModels, PROVIDER, tempFolder, type Turn } from "./index";

const request: ModelRequest = { model: MODEL, system: "", tools: [], messages: [], thinking: "default", maxOutput: null, session: "one" };
const server = { provider: PROVIDER, secrets: {} };
function ask(turns: Parameters<typeof madeUpModels>[0], signal = new AbortController().signal) {
	const models = madeUpModels(turns);
	const pieces: Piece[] = [];
	return { models, pieces, send: () => models.send(server, request, signal, (piece) => pieces.push(piece)) };
}

test("the home of the tests isn't the user's", () => {
	expect(homedir()).toContain("arbor-test-");
	const [one, two] = [tempFolder(), tempFolder()];
	expect(existsSync(one)).toBe(true);
	expect(one === two).toBe(false);
});

test("the made-up model streams what it then gives whole", async () => {
	const { pieces, send, models } = ask([{ thinking: "Let me see", text: "Reading the file.", calls: [{ name: "read", args: { path: "a.ts" } }] }, { text: "Done" }]);
	const answer = await send();
	const joined = (type: string) => pieces.map((piece) => (piece.type === type && "text" in piece ? piece.text : "")).join("");
	expect(joined("thinking")).toBe(answer.thinking);
	expect(joined("text")).toBe("Reading the file.");
	expect(joined("args")).toBe('{"path":"a.ts"}');
	expect(answer).toMatchObject({ end: "calls", calls: [{ id: "call-1", name: "read" }] });
	expect((await send()).end).toBe("done");
	await expect(send()).rejects.toThrow("2 turns");
	expect(models.requests).toHaveLength(3);
});

test("it fails and stops as a server does", async () => {
	const busy: Turn = { text: "Well", fail: new ModelError("busy", "Too many requests", 500, true) };
	await expect(ask([busy]).send()).rejects.toThrow("Too many requests");
	const stopper = new AbortController();
	const sent = ask([{ text: "a", wait: new Promise(() => {}) }], stopper.signal).send();
	setTimeout(() => stopper.abort(), 5);
	expect(await sent.catch((error) => error)).toMatchObject({ kind: "stopped", begun: true });
});

test("the made-up engine keeps what a tool asks of it", async () => {
	const host = madeUpHost({ settings: { "commands.timeout": 5 } });
	const context = madeUpContext({ mode: "plan" }, host);
	context.replies.push("blue", "hush");
	expect(await context.ask("Which colour?", [])).toBe("blue");
	expect(await context.askSecret("mcp/key", "It needs a key")).toBe(true);
	expect(await context.ask("And now?", [])).toBeNull();
	expect(await host.secrets.get("mcp/key", "test")).toBe("hush");
	expect(host.setting("commands.timeout")).toBe(5);
	expect(() => host.setting("nothing")).toThrow("nothing");
	const over = host.addJob("one", { id: "j", kind: "command", title: "", since: 0, until: null, log: null }, () => {});
	expect(host.jobs).toHaveLength(1);
	over();
	over();
	expect(host.jobs).toHaveLength(0);
});

test("nothing in the page or under it can make elements of a text", () => {
	for (const part of ["view", "page"]) {
		const root = join(import.meta.dirname, "..", part);
		for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
			if (/\.tsx?$/.test(file) && !/\.test\./.test(file)) expect([file, /innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|DOMParser|document\.write/i.exec(readFileSync(join(root, file), "utf8"))?.[0]]).toEqual([file, undefined]);
		}
	}
});

test("no test finds the Claude Code or the Codex that this computer's apps brought along", () => {
	for (const [name, folder] of [["APPDATA", "Roaming"], ["LOCALAPPDATA", "Local"]]) expect(process.env[name]).toBe(join(homedir(), "AppData", folder));
	expect(homedir()).toContain("arbor-test-");
});
