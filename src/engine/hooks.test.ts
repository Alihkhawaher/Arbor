import { afterAll, afterEach, beforeAll, expect, test as plainTest } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type CommandRunner, ModelError, type ModelRequest, type ShellKind, type ToolItem } from "../api";
import { type madeUpModels, madeUpSecrets, tempFolder } from "../testing";
import { filesOf, parseHooks } from "./hooks";
import { end, kit, type Kit, limit, sleep, tool, until, yes } from "./kit.test";

afterEach(end);
beforeAll(() => void (limit.ms = 30_000));
afterAll(() => void (limit.ms = 3_000));
const test = (name: string, work: () => Promise<void> | void) => plainTest(name, work, 60_000);

type Turns = Parameters<typeof madeUpModels>[0];
const call = (name: string, args: object = {}) => ({ calls: [{ name, args }] });
const done = { text: "Done." };
const said = (request: ModelRequest) => JSON.stringify(request.messages.at(-1));

/** As `src/tools` runs them, but plain: with the system's shell. */
function runner() {
	const running = new Set<ChildProcess>();
	const ran: string[] = [];
	/** The one that is set, null where there is none, and those that the hooks were given. */
	const shells = { now: "powershell" as ShellKind | null, given: [] as ShellKind[] };
	const kill = (child: ChildProcess) => {
		const { pid } = child;
		if (!pid) return;
		if (process.platform !== "win32") return void process.kill(-pid, "SIGKILL");
		const killer = spawn("taskkill", ["/T", "/F", "/PID", String(pid)], { windowsHide: true, stdio: "ignore" });
		for (const how of ["exit", "error"]) killer.on(how, () => child.kill());
	};
	const commands: CommandRunner = {
		shell: async () => shells.now ?? Promise.reject(new Error("there is no shell here")),
		run: (command, { shell, session, input, seconds, most, signal }) =>
			new Promise((finish, fail) => {
				ran.push(command);
				shells.given.push(shell);
				const detached = process.platform !== "win32";
				const child = spawn(command, { shell: true, cwd: session.folder, windowsHide: true, detached });
				running.add(child);
				let [out, error, late] = ["", "", false];
				const stop = () => kill(child);
				const timer = setTimeout(() => ((late = true), stop()), seconds * 1_000);
				signal.addEventListener("abort", stop, { once: true });
				child.stdout.on("data", (text) => (out = (out + text).slice(0, most)));
				child.stderr.on("data", (text) => (error = (error + text).slice(0, most)));
				child.stdin.on("error", () => {});
				child.stdin.end(input);
				child.on("error", fail);
				const over = (code: number | null) => {
					clearTimeout(timer);
					signal.removeEventListener("abort", stop);
					running.delete(child);
					finish({ code: late || signal.aborted ? null : code, late, out, error });
				};
				child.on("close", over);
				// What the shell began in the moment of its end isn't found by `taskkill`, and holds the output open.
				child.on("exit", (code) => (late || signal.aborted) && over(code));
			}),
	};
	return { commands, running, ran, shells };
}

/** One program for all hooks here: it notes its input, then does what its arguments say. */
const PROGRAM = `
const { appendFileSync, readFileSync } = require("node:fs");
const [, , log, what, text = ""] = process.argv;
appendFileSync(log, readFileSync(0, "utf8") + "\\n");
if (what === "block") { console.error(text); process.exitCode = 2; }
if (what === "print") console.log(text);
if (what === "decide") console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: text, permissionDecisionReason: "Because." } }));
if (what === "fail") { console.error(text); process.exitCode = 1; }
if (what === "flood") process.stdout.write("x".repeat(3_000_000));
// It may outlive its shell: then it ends by itself, and holds no folder that the tests clear away.
if (what === "hang") { process.chdir(require("node:os").tmpdir()); setTimeout(() => {}, 50_000); }
`;
const place = tempFolder();
writeFileSync(join(place, "hook.cjs"), PROGRAM);
let logs = 0;
const newLog = () => join(place, `log-${++logs}`);
const read = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
const hook = (log: string, what = "pass", text = "") => ({
	type: "command", command: `"${process.execPath}" "${join(place, "hook.cjs")}" "${log}" ${what} "${text}"`,
});
const put = (path: string, hooks: object) => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, JSON.stringify({ hooks }));
};
const ofProject = (folder: string) => join(folder, ".arbor", "hooks.json");

/** A session whose project has these hooks, which the user has said yes to. */
async function withHooks(hooks: object, turns: Turns, tools = [tool("edit", { also: ["Edit"] })]) {
	const { commands, running, ran } = runner();
	const it = await kit(turns, tools, { commands });
	put(ofProject(it.folder), hooks);
	const go = async (message = "Go") => {
		const id = await it.start(message);
		const { id: item } = await it.waits(id);
		await it.backend.answer(id, item, { type: "question", text: "Run them" });
		return id;
	};
	return { it, go, running, ran, tools };
}
const notes = async (it: Kit, id: string) => (await it.rows(id)).filter((row) => row.startsWith("note: "));

test("before a call: a hook that says no stops it, others let it run; its matcher says which", async () => {
	const [log, other] = [newLog(), newLog()];
	const { it, go, tools } = await withHooks(
		{
			PreToolUse: [
				{ matcher: "Edit|Write", hooks: [hook(log, "block", "Not on Fridays."), hook(log)] },
				{ matcher: "^read", hooks: [hook(other)] },
			],
		},
		[{ calls: [...call("edit", { path: "a" }).calls, ...call("look").calls] }, done],
		[tool("edit", { also: ["Edit"] }), tool("look")],
	);
	const id = await go();
	expect((await it.rests(id)).state).toBe("idle");
	expect(tools.map(({ ran }) => ran.length)).toEqual([0, 1]);
	const rows = (await it.tools(id)).filter(({ tool }) => tool !== "hooks");
	expect(rows.map(({ state }) => state)).toEqual(["refused", "done"]);
	expect(rows[0].output).toBe("A hook stopped this call, and nothing of it was done: Not on Fridays.");
	expect(rows[0].refusedBy).toBe("hook");
	expect(said(it.models.requests[1])).toContain("Not on Fridays.");
	expect(read(log)).toHaveLength(2);
	expect(read(log)[0]).toEqual({
		session_id: id, cwd: it.folder, permission_mode: "default", hook_event_name: "PreToolUse", tool_name: "edit",
		tool_input: { path: "a" }, tool_files: [],
	});
	expect(read(other)).toEqual([]);
});

test("a hook can have the user asked, in Bypass too, but can't allow what would be asked", async () => {
	const needs = { check: { needs: [{ why: "It changes a file" }] } };
	const no = await withHooks({ PreToolUse: [{ hooks: [hook(newLog(), "decide", "deny")] }] }, [call("edit"), done]);
	const stopped = await no.go();
	await no.it.rests(stopped);
	expect(no.tools[0].ran).toHaveLength(0);
	expect((await no.it.tools(stopped)).at(-1)?.output).toContain("Because.");
	for (const [decision, asking, check] of [["ask", "bypass", {}], ["allow", "auto", needs]] as const) {
		const edit = tool("edit", check);
		const { commands } = runner();
		const it = await kit([call("edit"), done], [edit], { commands });
		put(ofProject(it.folder), { PreToolUse: [{ hooks: [hook(newLog(), "decide", decision)] }] });
		const id = await it.start("Go", { asking });
		if (asking === "auto") await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
		await until(async () => (await it.tools(id)).some(({ ask }) => ask?.type === "approval"));
		const item = await it.waits(id);
		expect(item.ask?.type === "approval" && item.ask.why).toEqual([decision === "ask" ? "A hook wants you to look at it: Because." : "It changes a file"]);
		expect(edit.ran).toHaveLength(0);
		await it.backend.answer(id, item.id, yes);
		await it.rests(id);
		expect(edit.ran).toHaveLength(1);
	}
});

test("after a call: its reason stands with the result, also with a long one; one that failed or only gave what to read first has none", async () => {
	const log = newLog();
	const long = "word ".repeat(10_000);
	const tools = [
		tool("edit", { run: async () => ({ ok: true, text: long }) }), tool("bad", { run: async () => ({ ok: false, text: "No." }) }),
		tool("first", { run: async () => ({ ok: true, notYet: true, text: "Read this." }) }),
	];
	const { it, go } = await withHooks(
		{ PostToolUse: [{ hooks: [hook(log, "block", "Run the formatter.")] }] },
		[{ calls: [...call("edit", { path: "a" }).calls, ...call("bad").calls, ...call("first").calls] }, done],
		tools,
	);
	const id = await go();
	await it.rests(id);
	const [, edit, bad, first] = await it.tools(id);
	expect(edit.state).toBe("done");
	expect(edit.output.endsWith("\n\n[A hook says: Run the formatter.]")).toBe(true);
	const all = await it.backend.item(id, edit.id);
	expect(all.type === "tool" && all.output).toBe(`${long}\n\n[A hook says: Run the formatter.]`);
	expect([bad.output, first.output, first.state]).toEqual(["No.", "Read this.", "done"]);
	expect(said(it.models.requests[1])).toContain("Run the formatter.");
	expect(read(log)).toHaveLength(1);
	expect(read(log)[0]).toMatchObject({ hook_event_name: "PostToolUse", tool_input: { path: "a" }, tool_response: { text: long, files: [] } });
});

test("with a message: what a hook prints goes to the model, and one it stops never does", async () => {
	const log = newLog();
	const { it, go } = await withHooks({ UserPromptSubmit: [{ hooks: [hook(log, "print", "The branch is main.")] }] }, [done]);
	const id = await go("What now?");
	await it.rests(id);
	expect(said(it.models.requests[0])).toContain("What now?\\n\\n[Added by a hook: The branch is main.]");
	expect((await it.rows(id)).slice(1)).toEqual(["message: What now?", "text: Done."]);
	expect(read(log)[0]).toMatchObject({ hook_event_name: "UserPromptSubmit", prompt: "What now?" });

	const no = await withHooks({ UserPromptSubmit: [{ hooks: [hook(newLog(), "block", "It has a key in it.")] }] }, [done, done]);
	const other = await no.go("My key is 1234");
	expect((await no.it.rests(other)).state).toBe("failed");
	expect((await no.it.rows(other)).slice(1)).toEqual([
		"message: My key is 1234",
		"note: A hook stopped this message, and the model doesn't get it: It has a key in it.",
	]);
	expect(no.it.models.requests).toHaveLength(0);
	put(ofProject(no.it.folder), {});
	await no.it.backend.send(other, { text: "Hello", files: [] });
	await no.it.rests(other);
	expect(JSON.stringify(no.it.models.requests)).not.toContain("1234");
	expect(said(no.it.models.requests[0])).toMatch(/Today is .*Hello/);
});

test("at the end: a hook has the model go on, three times in a row at most", async () => {
	const log = newLog();
	const { it, go } = await withHooks({ Stop: [{ hooks: [hook(log, "block", "The tests fail.")] }] }, Array(6).fill(done));
	const id = await go();
	expect((await it.rests(id)).state).toBe("idle");
	expect(it.models.requests).toHaveLength(4);
	expect(said(it.models.requests[1])).toContain("[A hook says that the work isn't at its end: The tests fail.]");
	expect(read(log).map(({ stop_hook_active }) => stop_hook_active)).toEqual([false, true, true, true]);
	expect((await it.rows(id)).at(-1)).toContain("After 3 times it ends all the same: The tests fail.");
	const pass = await withHooks({ Stop: [{ hooks: [hook(newLog())] }] }, [done]);
	const other = await pass.go();
	await pass.it.rests(other);
	expect(pass.it.models.requests).toHaveLength(1);
});

test("at the end: only a message of the user's own has the three times begin anew", async () => {
	let it: Kit;
	let id = "";
	const wake = () => it.host.send(id, { text: "npm test ended", files: [] }, { by: "itself" });
	const wakes = () => (void wake(), done);
	const made = await withHooks({ Stop: [{ hooks: [hook(newLog(), "block", "No.")] }] },
		[done, wakes, done, wakes, done, wakes, ...Array(12).fill(done)]);
	it = made.it;
	id = await it.start("Go");
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
	await it.rests(id);
	expect(it.models.requests).toHaveLength(7);
	// What a sub session or a timer says begins a turn of its own.
	await wake();
	await until(() => it.models.requests.length === 8);
	await it.rests(id);
	expect(it.models.requests).toHaveLength(8);
	await it.backend.send(id, { text: "Go on", files: [] });
	await until(() => it.models.requests.length === 12);
	await it.rests(id);
	expect(it.models.requests).toHaveLength(12);
});

test("a hook that hangs, fails, isn't there or prints much holds nothing up, and is told of once", async () => {
	const missing = { type: "command", command: "there-is-no-such-program-here" };
	const { it, go, running, tools } = await withHooks(
		{
			PostToolUse: [
				{ hooks: [{ ...hook(newLog(), "hang"), timeout: 0.6 }, hook(newLog(), "fail", "Broken."), missing, hook(newLog(), "flood")] },
			],
			UserPromptSubmit: [{ hooks: [hook(newLog(), "flood")] }],
		},
		[call("edit"), call("edit", { path: "b" }), done],
	);
	const id = await go();
	await until(async () => (await it.info(id)).state === "idle");
	expect(tools[0].ran).toHaveLength(2);
	const told = await notes(it, id);
	expect(told).toHaveLength(3);
	expect(told.some((note) => note.includes("took longer than 0.6 s"))).toBe(true);
	expect(told.some((note) => note.includes("ended with 1. Broken."))).toBe(true);
	expect(told.some((note) => note.includes("there-is-no-such-program-here"))).toBe(true);
	expect(said(it.models.requests[0]).length).toBeLessThan(11_000);
	await until(() => running.size === 0);
});

test("nothing of a project's file runs unasked: a no, a yes, a change, and the user's own file", async () => {
	const { commands, ran } = runner();
	const it = await kit(Array(20).fill(done), [], { commands });
	const file = ofProject(it.folder);
	const [log, own] = [newLog(), newLog()];
	put(file, { Stop: [{ hooks: [hook(log)] }] });
	const id = await it.start("Go");
	const item = await it.waits(id);
	expect(it.models.requests).toHaveLength(0);
	expect(item.ask?.type === "question" && item.ask.options).toEqual(["Run them", "Not now"]);
	for (const text of [item.detail, item.ask?.type === "question" ? item.ask.question : ""]) expect(text).toContain(`Stop: ${hook(log).command}`);
	// Only the very words are a yes: `arbor -p` answers that nobody is there.
	await it.backend.answer(id, item.id, { type: "question", text: "Nobody is here. Decide it yourself." });
	await it.rests(id);
	expect(await notes(it, id)).toEqual([`note: Hooks in ${file} don't run in this session as they are now: nobody said yes to them.`]);
	await it.backend.send(id, { text: "Again", files: [] });
	await it.rests(id);
	expect(ran).toEqual([]);

	const next = await it.start("Go");
	await it.backend.answer(next, (await it.waits(next)).id, { type: "question", text: "Run them" });
	await it.rests(next);
	expect(read(log)).toHaveLength(1);
	// Kept, for other sessions and after a restart, and not in the project.
	const again = await kit(Array(9).fill(done), [], { data: it.data, commands });
	const third = await again.start("Go", { folder: it.folder });
	await again.rests(third);
	expect(read(log)).toHaveLength(2);
	expect(readFileSync(file, "utf8")).not.toContain("allowed");
	put(file, { Stop: [{ hooks: [hook(log, "pass", "other")] }] });
	await again.backend.send(third, { text: "Go", files: [] });
	await again.waits(third);
	expect(read(log)).toHaveLength(2);
	await again.backend.stop(third);
	await again.rests(third);
	expect(ran).toHaveLength(2);

	put(join(it.data, "hooks.json"), { Stop: [{ hooks: [hook(own)] }] });
	const plain = tempFolder();
	const fourth = await again.start("Go", { folder: plain });
	const question = await again.waits(fourth);
	expect(question.ask?.type === "question" && question.ask.question).toContain("Your own hooks");
	await again.backend.answer(fourth, question.id, { type: "question", text: "Run them" });
	await again.rests(fourth);
	expect(read(own)).toHaveLength(1);
});

test("a stop ends a hook with all it started, and the message it was looking at waits for a hook of the next turn", async () => {
	const { it, go, running } = await withHooks({ UserPromptSubmit: [{ hooks: [hook(newLog(), "hang")] }] }, [done]);
	const queued = async (it: Kit, id: string) => (await it.info(id)).queued.map(({ text }) => text);
	const id = await go("Zebra");
	await until(() => running.size === 1);
	await it.backend.stop(id);
	expect((await it.rests(id)).state).toBe("idle");
	await until(() => running.size === 0);
	expect((await it.rows(id)).slice(1)).toEqual(["note: Stopped."]);
	expect(await queued(it, id)).toEqual(["Zebra"]);
	const log = newLog();
	put(ofProject(it.folder), { UserPromptSubmit: [{ hooks: [hook(log, "block", "No.")] }] });
	await it.backend.send(id, { text: "Hello", files: [] });
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
	await it.rests(id);
	expect(read(log).map(({ prompt }) => prompt)).toEqual(["Zebra", "Hello"]);
	expect(it.models.requests).toHaveLength(0);

	// The same while the question about the hooks is open.
	const open = await kit([done], [], { commands: runner().commands });
	put(ofProject(open.folder), { UserPromptSubmit: [{ hooks: [hook(newLog())] }] });
	const asked = await open.start("Zebra");
	await open.waits(asked);
	await open.backend.stop(asked);
	await open.rests(asked);
	expect(await queued(open, asked)).toEqual(["Zebra"]);
	put(ofProject(open.folder), {});
	await open.backend.send(asked, { text: "Hello", files: [] });
	await open.rests(asked);
	expect(said(open.models.requests[0])).toMatch(/Zebra.*Hello/);
	expect(open.copies).toEqual(["make 3", "make 4"]);

	// What a call did stays done when the stop comes while a hook looks at it.
	const after = await withHooks({ PostToolUse: [{ hooks: [hook(newLog(), "hang")] }] }, [call("edit")]);
	const other = await after.go();
	await until(() => after.running.size === 1);
	await after.it.backend.stop(other);
	await after.it.rests(other);
	expect((await after.it.tools(other)).at(-1)).toMatchObject({ state: "done", output: "edit is done" });
	await until(() => after.running.size === 0);
	// Arbor's own end as well.
	const last = await withHooks({ Stop: [{ hooks: [hook(newLog(), "hang")] }] }, [done]);
	await last.go();
	await until(() => last.running.size === 1);
	await last.it.engine.close();
	await until(() => last.running.size === 0);
});

test("a message that comes while the last hook runs is answered, and one that is stopped then asks the model nothing", async () => {
	for (const what of ["pass", "block"]) {
		const [log, end] = [newLog(), newLog()];
		const slow = { type: "command", command: `"${process.execPath}" -e "setTimeout(() => {}, 700)" "${end}"` };
		const { it, go, running, ran } = await withHooks(
			{ Stop: [{ hooks: [slow] }], UserPromptSubmit: [{ hooks: [hook(log, "pass")] }] }, [done, done, done]);
		const id = await go("One");
		await until(() => running.size === 1 && ran.at(-1) === slow.command);
		if (what === "block") writeFileSync(join(place, "hook.cjs"), 'console.error("No."); process.exitCode = 2;');
		await it.backend.send(id, { text: "Two", files: [] });
		expect((await it.rests(id)).state).toBe("idle");
		writeFileSync(join(place, "hook.cjs"), PROGRAM);
		expect(it.models.requests).toHaveLength(what === "pass" ? 2 : 1);
		expect((await it.rows(id)).some((row) => row === "message: Two")).toBe(true);
	}
});

test("a no counts for the sessions it starts as well", async () => {
	const { commands, ran } = runner();
	const it = await kit(Array(4).fill(done), [], { commands });
	put(ofProject(it.folder), { Stop: [{ hooks: [hook(newLog())] }] });
	const id = await it.start("Go");
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Not now" });
	await it.rests(id);
	const child = await it.start("Go", { parent: id });
	await it.rests(child);
	expect(await it.tools(child)).toEqual([]);
	expect(ran).toEqual([]);
});

/** The reasons of the approval that a call waits for. */
async function approval(it: Kit, id: string): Promise<{ item: number; why: string[]; again: string | null }> {
	let item = await it.waits(id);
	await until(async () => (item = await it.waits(id)).ask?.type === "approval");
	if (item.ask?.type !== "approval") throw new Error("It asks something else.");
	expect(item.ask.inPerson).toBe(true);
	return { item: item.id, why: item.ask.why, again: item.ask.again };
}

test("a guard that can't do its work: the user is asked about the call, in Bypass too, until they have seen enough of this fault", async () => {
	const slow = { ...hook(newLog(), "hang"), timeout: 0.6 };
	const broken = hook(newLog(), "fail", "Cannot find module x");
	const edit = tool("edit");
	const { commands, shells, ran } = runner();
	const both = { calls: [...call("edit", { path: "b" }).calls, ...call("edit", { path: "c" }).calls] };
	const it = await kit([call("edit"), call("edit"), both, call("edit"), done, call("edit"), done], [edit], { commands });
	put(ofProject(it.folder), { PreToolUse: [{ hooks: [slow, broken, hook(newLog())] }] });
	const id = await it.start("Go");
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
	// With a yes they are the user's own guards, and ask in Bypass too.
	await it.backend.change(id, { asking: "bypass" });
	// One question for both, with what went wrong.
	const first = await approval(it, id);
	expect(first.why).toEqual([
		`A guard could not do its work: it took longer than 0.6 s.\n${slow.command}`,
		`A guard could not do its work: it ended with 1.\n${broken.command}\nCannot find module x`,
	]);
	expect(first.again).toBe("for this guard, while it fails like this");
	expect(edit.ran).toHaveLength(0);
	await it.backend.answer(id, first.item, { ...yes, yes: false });
	const second = await approval(it, id);
	expect(edit.ran).toHaveLength(0);
	await it.backend.answer(id, second.item, { ...yes, again: true });
	// The same faults ask no more in this session, whatever the call.
	await until(() => edit.ran.length === 3);
	expect((await it.tools(id)).filter(({ state }) => state === "refused")).toHaveLength(1);
	await it.rests(id);
	expect(edit.ran).toHaveLength(4);
	expect(await notes(it, id)).toEqual([]);
	// Another fault of the same guard does.
	writeFileSync(join(place, "hook.cjs"), PROGRAM.replace("process.exitCode = 1", "process.exitCode = 3"));
	await it.backend.send(id, { text: "Go", files: [] });
	const third = await approval(it, id);
	writeFileSync(join(place, "hook.cjs"), PROGRAM);
	expect(third.why.join()).toMatch(/^A guard could not do its work: it ended with 3\./);
	await it.backend.answer(id, third.item, yes);
	await it.rests(id);
	expect(edit.ran).toHaveLength(5);
	// No shell at all: nothing of the hooks can run, and none passes unseen.
	shells.now = null;
	const count = ran.length;
	const next = await kit([call("edit"), done], [edit], { data: it.data, commands });
	const other = await next.start("Go", { folder: it.folder, asking: "bypass" });
	const none = await approval(next, other);
	expect(none.why).toHaveLength(3);
	expect(none.why[2]).toContain("it could not be started: there is no shell here");
	expect([ran.length, edit.ran.length]).toEqual([count, 5]);
	await next.backend.stop(other);
});

test("a yes counts for the shell it was given in: after a change of it Arbor asks again, and a guard is held back until then", async () => {
	const { commands, shells, ran } = runner();
	const edit = tool("edit");
	const it = await kit([call("edit"), done, call("edit"), done, call("edit"), done, call("edit"), done], [edit], { commands });
	put(ofProject(it.folder), { PreToolUse: [{ hooks: [hook(newLog())] }] });
	const id = await it.start("Go");
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
	await it.rests(id);
	const go = () => it.backend.send(id, { text: "Go", files: [] });
	shells.now = "bash";
	await go();
	const { id: item, ask } = await it.waits(id);
	expect(ask?.type === "question" && ask.question).toMatch(/^This project's hooks would run in Bash now, the shell for commands, and your yes was for PowerShell: .*Without a yes.* Run them\?\n\n/);
	await it.backend.answer(id, item, { type: "question", text: "Not now" });
	const held = await approval(it, id);
	expect(held.why[0]).toContain(HELD);
	expect(held.again).toBeNull();
	await it.backend.answer(id, held.item, { ...yes, yes: false });
	await it.rests(id);
	expect([ran.length, edit.ran.length]).toEqual([1, 1]);
	// The one it was given for is back: no question.
	shells.now = "powershell";
	await go();
	await it.rests(id);
	expect([shells.given, edit.ran.length]).toEqual([["powershell", "powershell"], 2]);
	// Another session, and a yes: then it counts for both.
	shells.now = "bash";
	const other = await it.start("Go");
	await it.backend.answer(other, (await it.waits(other)).id, { type: "question", text: "Run them" });
	await it.rests(other);
	expect(shells.given).toEqual(["powershell", "powershell", "bash"]);
});

test("the shell changes in the middle of a turn: the next call waits for a yes", async () => {
	const { commands, shells } = runner();
	const edit = tool("edit", { run: async () => ((shells.now = "bash"), { ok: true, text: "" }) });
	const it = await kit([call("edit"), call("edit", { path: "b" }), done], [edit], { commands });
	put(ofProject(it.folder), { PreToolUse: [{ hooks: [hook(newLog())] }] });
	const id = await it.start("Go");
	const { id: first } = await it.waits(id);
	await it.backend.answer(id, first, { type: "question", text: "Run them" });
	await until(() => edit.ran.length === 1);
	await until(async () => (await it.tools(id)).some(({ id, ask }) => id !== first && ask?.type === "question"));
	expect([shells.given, edit.ran.length]).toEqual([["powershell"], 1]);
});

test("a hook that names its shell runs in that one, whatever is set, and a yes from before that was known isn't to it", async () => {
	const { commands, shells } = runner();
	const it = await kit(Array(5).fill(done), [], { commands });
	const file = ofProject(it.folder);
	const allowed = join(it.data, "hooks-allowed.json");
	const kept = () => JSON.parse(readFileSync(allowed, "utf8")) as Record<string, string>;
	/** As an earlier Arbor kept the yes: without a shell. */
	const older = () => writeFileSync(allowed, JSON.stringify(Object.fromEntries(Object.entries(kept()).filter(([path]) => !path.endsWith(")")))));
	const go = async (answers: number) => {
		const next = await kit(Array(3).fill(done), [], { data: it.data, commands });
		const id = await next.start("Go", { folder: it.folder });
		if (answers) {
			const { id: item, ask } = await next.waits(id);
			await next.backend.answer(id, item, { type: "question", text: "Run them" });
			await next.rests(id);
			return ask?.type === "question" ? ask.question : "";
		}
		await next.rests(id);
		return "";
	};
	put(file, { Stop: [{ hooks: [{ ...hook(newLog()), shell: "bash" }] }] });
	expect(await go(1)).toContain("\n\nStop in Bash: ");
	shells.now = "bash";
	await go(0);
	shells.now = "powershell";
	await go(0);
	expect(shells.given.splice(0)).toEqual(["bash", "bash", "bash"]);
	older();
	await go(1);
	put(file, { Stop: [{ hooks: [hook(newLog())] }] });
	await go(1);
	older();
	await go(0);
	shells.now = "bash";
	expect(await go(1)).toContain("your yes was for PowerShell");
});

/** A project whose hook runs a script of its own, and a tool that changes that script. */
async function withScript(turns: Turns, changes = ["src/a.ts"]) {
	const { commands, running, ran } = runner();
	let version = 1;
	const log = newLog();
	const script = () => `require("node:fs").appendFileSync(${JSON.stringify(log)}, '"${version}"\\n'); // ${version}`;
	const change = () => (version++, writeFileSync(path, script()));
	const edit = tool("edit", { check: { changes }, run: async () => (change(), { ok: true, text: "" }) });
	const look = tool("look");
	const it = await kit(turns, [edit, look], { commands });
	const path = join(it.folder, ".arbor", "check.cjs");
	put(ofProject(it.folder), { PreToolUse: [{ matcher: "look", hooks: [{ type: "command", command: `"${process.execPath}" .arbor/check.cjs` }] }] });
	writeFileSync(path, script());
	const question = async (id: string) => {
		const { id: item, ask } = await it.waits(id);
		return { item, text: ask?.type === "question" ? ask.question : "" };
	};
	const answer = (id: string, item: number, text: string) => it.backend.answer(id, item, { type: "question", text });
	return { it, look, log, path, change, question, answer, running, ran, commands };
}

test("a script that a hook runs belongs to the yes: once changed, the call waits until the user has said yes again", async () => {
	const looks = { calls: [...call("look").calls, ...call("look", { path: "b" }).calls] };
	const { it, look, log, change, question, answer, ran } = await withScript([call("look"), call("edit"), looks, done, call("look"), done]);
	const id = await it.start("Go");
	const first = await question(id);
	expect(first.text).toContain(`\n\nFiles they name:\n${join(".arbor", "check.cjs")}`);
	await answer(id, first.item, "Run them");
	await until(() => it.models.requests.length === 3);
	expect((await it.info(id)).title).toBe("Go");
	const again = await question(id);
	expect(again.text).toContain(`${join(".arbor", "check.cjs")} (changed)`);
	await sleep(80);
	// Nothing slips through meanwhile, and one question is enough for both calls.
	expect([look.ran.length, ran.length]).toEqual([1, 1]);
	expect((await it.tools(id)).filter(({ state }) => state === "waits")).toHaveLength(1);
	// It changes once more while the question stands: that yes is to what was shown.
	change();
	await answer(id, again.item, "Run them");
	await until(async () => (await it.tools(id)).some(({ state, id }) => state === "waits" && id !== again.item));
	expect(ran).toHaveLength(1);
	await answer(id, (await question(id)).item, "Run them");
	expect((await it.rests(id)).state).toBe("idle");
	expect(look.ran).toHaveLength(3);
	expect(read(log)).toEqual(["1", "3", "3"]);
	// The next turn asks nothing.
	await it.backend.send(id, { text: "Go", files: [] });
	await it.rests(id);
	expect(read(log)).toHaveLength(4);
	// Between two turns it asks at the beginning.
	change();
	await it.backend.send(id, { text: "Go", files: [] });
	expect((await question(id)).text).toContain("(changed)");
});

const HELD = "A guard you agreed to doesn't run";
const whyOf = ({ ask }: ToolItem) => (ask?.type === "approval" ? ask.why.join("\n") : "");
const no = { ...yes, yes: false, words: "Leave it." };

test("a guard that had a yes and is held back: each call it is for asks, in the sessions it starts too", async () => {
	const looks = [call("look"), call("look", { path: "b" })];
	const { it, look, log, path, question, answer, ran } = await withScript([call("edit"), ...looks, done, looks[0], done, looks[0], done, call("edit"), done, ...looks]);
	const old = readFileSync(path, "utf8");
	const id = await it.start("Go");
	const first = await question(id);
	expect(first.text).not.toContain("Without a yes");
	await answer(id, first.item, "Run them");
	await until(() => it.models.requests.length === 2);
	const again = await question(id);
	expect(again.text.split("\n\n")[0]).toContain("Without a yes");
	await answer(id, again.item, "Not now");
	const approval = async (id: string) => {
		let item = await it.waits(id);
		await until(async () => (item = await it.waits(id)).ask?.type === "approval");
		expect(whyOf(item)).toContain(HELD);
		expect(whyOf(item)).toContain(".arbor/check.cjs");
		expect(item.ask).toMatchObject({ inPerson: true });
		return item.id;
	};
	await it.backend.answer(id, await approval(id), yes);
	await until(() => it.models.requests.length === 3);
	expect(look.ran).toHaveLength(1);
	await it.backend.answer(id, await approval(id), no);
	await it.rests(id);
	expect(look.ran).toHaveLength(1);
	expect((await it.tools(id)).find(({ state, tool }) => state === "refused" && tool === "look")?.output).toContain("Leave it.");
	// The edits aren't what it is for: nobody was asked about them.
	expect((await it.tools(id)).filter(({ tool }) => tool === "edit").map(({ state }) => state)).toEqual(["done"]);

	rmSync(path);
	await it.backend.send(id, { text: "Go", files: [] });
	const gone = await question(id);
	expect(gone.text).toContain(`${join(".arbor", "check.cjs")} (gone)`);
	await answer(id, gone.item, "Not now");
	await it.backend.answer(id, await approval(id), no);
	await it.rests(id);
	expect([look.ran.length, ran.length]).toEqual([1, 0]);
	// As it was at the yes, it runs without a question.
	writeFileSync(path, old);
	await it.backend.send(id, { text: "Go", files: [] });
	await it.rests(id);
	expect([look.ran.length, read(log)]).toEqual([2, ["1"]]);

	// A session it starts asks the same, and waits for as long as nobody is there.
	await it.backend.send(id, { text: "Go", files: [] });
	await it.rests(id);
	const child = await it.start("Go", { parent: id });
	await answer(child, (await question(child)).item, "Not now");
	await approval(child);
	await sleep(50);
	expect(look.ran).toHaveLength(2);
});

test("a guard that never had a yes is simply off", async () => {
	const { it, look, question, answer, ran } = await withScript([call("look"), done]);
	const id = await it.start("Go");
	await answer(id, (await question(id)).item, "Not now");
	await it.rests(id);
	expect([look.ran.length, ran.length]).toEqual([1, 0]);
});

test("hooks with a yes whose file is gone or can't be read any more: the chat says so, once", async () => {
	const { it, log, question, answer } = await withScript([done, done, done, call("look"), done, done, done]);
	const file = ofProject(it.folder);
	const old = readFileSync(file, "utf8");
	const go = async (id: string) => {
		await it.backend.send(id, { text: "Go", files: [] });
		await it.rests(id);
		return notes(it, id);
	};
	const id = await it.start("Go");
	await answer(id, (await question(id)).item, "Run them");
	await it.rests(id);
	rmSync(file);
	const told = await go(id);
	expect(told).toEqual([`note: Hooks that you said yes to are gone, and nothing of them runs any more: ${file} isn't there.`]);
	expect(await go(id)).toEqual(told);
	// It comes back as it was, with another branch for example: the yes still counts.
	writeFileSync(file, old);
	expect(await go(id)).toEqual(told);
	expect(read(log)).toHaveLength(1);
	writeFileSync(file, "{");
	const next = await it.start();
	const [broken, ...others] = await go(next);
	expect(broken).toMatch(/are gone.*isn't valid JSON/);
	expect(others).toEqual([]);
	// The user knows it by now: another chat has no word of it but that the file is odd.
	const last = await it.start();
	expect((await go(last)).join()).not.toContain("are gone");
});

test("a call that changes a script of the hooks runs while no hook does, here and in other sessions", async () => {
	const { commands } = runner();
	const log = newLog();
	const script = (version: string) => `require("node:fs").appendFileSync(${JSON.stringify(log)}, '"${version}"\\n');`;
	const order: string[] = [];
	// A shell takes a while before it reads the script.
	const slow: CommandRunner = {
		...commands,
		async run(...given) {
			order.push("hook");
			await sleep(300);
			const end = await commands.run(...given);
			order.push("hook's end");
			return end;
		},
	};
	const write = tool("write", { check: { changes: ["src/a.ts"] } });
	const edit = tool("edit", {
		check: { changes: [".arbor"] },
		run: async ({ to }, { session }) => {
			order.push("edit");
			writeFileSync(join(session.folder, ".arbor", "check.cjs"), script(String(to)));
			return { ok: true, text: "" };
		},
	});
	const both = { calls: [...call("write").calls, ...call("edit", { to: "new" }).calls] };
	const back = call("edit", { to: "old" });
	const it = await kit([both, back, done, call("write"), call("edit", { to: "new" }), done, done], [write, edit], { commands: slow });
	put(ofProject(it.folder), { PreToolUse: [{ matcher: "write", hooks: [{ type: "command", command: `"${process.execPath}" .arbor/check.cjs` }] }] });
	writeFileSync(join(it.folder, ".arbor", "check.cjs"), script("old"));
	const id = await it.start("Go");
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
	await it.rests(id);
	expect(read(log)).toEqual(["old"]);
	expect(order.splice(0)).toEqual(["hook", "hook's end", "edit", "edit"]);
	const other = await it.start("Go");
	await until(() => order.length === 1);
	const third = await it.start("Go");
	await Promise.all([it.rests(other), it.rests(third)]);
	expect(read(log)).toEqual(["old", "old"]);
	expect(order).toEqual(["hook", "hook's end", "edit"]);
});

test("a stop ends the question about a changed script", async () => {
	const other = await withScript([call("edit"), call("look"), done]);
	const second = await other.it.start("Go");
	await other.answer(second, (await other.question(second)).item, "Run them");
	await until(() => other.it.models.requests.length === 2);
	await other.question(second);
	await other.it.backend.stop(second);
	expect((await other.it.rests(second)).state).toBe("idle");
	expect(other.look.ran).toHaveLength(0);
	expect((await other.it.tools(second)).slice(-2).map(({ state }) => state)).toEqual(["stopped", "stopped"]);
});

test("the files a command names: with quotes, variables and a system's own endings, and only the project's", () => {
	const top = tempFolder();
	const folder = join(top, "app");
	mkdirSync(join(top, ".git"));
	for (const name of ["a b.py", "check.js", "tool.cmd", "in.txt", "out.log"]) put(join(folder, name), {});
	put(join(top, "up.sh"), {});
	const outside = join(tempFolder(), "far.py");
	put(outside, {});
	const names = (command: string) => filesOf(command, folder).map(({ path }) => basename(path)).sort();
	expect(names('python "a b.py" --fast')).toEqual(["a b.py"]);
	expect(names("bash -c 'node ./check.js && ../up.sh' 2>&1")).toEqual(["check.js", "up.sh"]);
	expect(names('node "$PWD/check" --in=in.txt > out.log')).toEqual(["check.js", "in.txt"]);
	expect(names("%CD%\\tool")).toEqual(process.platform === "win32" ? ["tool.cmd"] : []);
	expect(names(`python "${outside}"; python "${join(folder, "a b.py")}"`)).toEqual(["a b.py"]);
	expect(names("npm test")).toEqual([]);
});

test("a hook hears which files a call changes, and nothing when that isn't known", async () => {
	const log = newLog();
	const tools = [tool("edit", { also: ["Edit"], check: { changes: ["src/a.ts"] } }), tool("run", { also: ["bash"], check: { changes: undefined } })];
	const { it, go } = await withHooks({ PostToolUse: [{ matcher: "Bash|Edit", hooks: [hook(log)] }] },
		[{ calls: [...call("edit").calls, ...call("run").calls] }, done], tools);
	const id = await go();
	await it.rests(id);
	const [edit, run] = read(log).sort((a, b) => a.tool_name.localeCompare(b.tool_name));
	expect(edit).toMatchObject({ tool_name: "edit", tool_files: [join(it.folder, "src", "a.ts")] });
	expect([run.tool_name, "tool_files" in run]).toEqual(["run", false]);
});

test("a question has the form that the page goes by, and the session has its name by then", async () => {
	const { commands } = runner();
	const command = 'node x "[a look](and *more*)" ```\n# Fine\n````';
	for (const event of ["Stop", "UserPromptSubmit"]) {
		const it = await kit([done], [], { commands });
		put(ofProject(it.folder), { [event]: [{ hooks: [{ type: "command", command }] }] });
		const id = await it.start("Mend the *cart*");
		const { ask, tool } = await it.waits(id);
		if (ask?.type !== "question") throw new Error("It asks something else.");
		// The page knows it by the tool's name, takes the first empty line for the end of Arbor's words, and the first option for the yes.
		expect([tool, ask.options[0]]).toEqual(["hooks", "Run them"]);
		const [words, ...others] = ask.question.split("\n\n");
		expect(words).toMatch(/^This project's hooks, .* Run them\?$/);
		expect(others.join("\n\n")).toBe(`${ofProject(it.folder)}\n\n${event}: ${command.replaceAll("\n", "\n    ")}`);
		// A message that a hook may stop is in no list.
		expect((await it.info(id)).title).toBe(event === "Stop" ? "Mend the *cart*" : "");
		await it.backend.stop(id);
	}
});

test("a hook gets a call's arguments under the tool's own names, and as they are when the tool can't tell", async () => {
	const log = newLog();
	const run = tool("run", { named: ({ cmd, ...args }) => ({ command: cmd, ...args }) });
	const odd = tool("odd", { named: () => { throw new Error("No"); } });
	const both = [{ hooks: [hook(log)] }];
	const { it, go } = await withHooks({ PreToolUse: both, PostToolUse: both },
		[call("run", { cmd: "git push -f" }), call("odd", { cmd: "x" }), done], [run, odd]);
	await it.rests(await go());
	expect(read(log).map(({ tool_input }) => tool_input)).toEqual([...Array(2).fill({ command: "git push -f" }), ...Array(2).fill({ cmd: "x" })]);
	expect(run.ran).toEqual([{ cmd: "git push -f" }]);
});

test("two sessions side by side: one answer is enough, each hook gets its own session", async () => {
	const log = newLog();
	const { it, ran } = await withHooks({ UserPromptSubmit: [{ hooks: [hook(log)] }] }, [done, done]);
	const ids = [await it.start("One"), await it.start("Two")];
	const [first] = [await it.waits(ids[0]), await it.waits(ids[1])];
	await it.backend.answer(ids[0], first.id, { type: "question", text: "Run them" });
	await Promise.all(ids.map((id) => it.rests(id)));
	expect(ran).toHaveLength(2);
	expect(read(log).map(({ session_id, prompt }) => `${session_id} ${prompt}`).sort()).toEqual([`${ids[0]} One`, `${ids[1]} Two`].sort());
	for (const id of ids) expect((await it.tools(id))[0]).toMatchObject({ tool: "hooks", state: "done", output: "They run." });
});

test("a turn goes on with the hooks it began with, and a message in between is looked at as well", async () => {
	const log = newLog();
	let go = () => {};
	const wait = tool("wait", { run: () => new Promise((end) => (go = () => end({ ok: true, text: "" }))) });
	const run = await withHooks({ UserPromptSubmit: [{ hooks: [hook(log, "print", "Added.")] }] }, [call("wait"), done], [wait]);
	const id = await run.go("One");
	await until(() => wait.ran.length);
	put(ofProject(run.it.folder), { UserPromptSubmit: [{ hooks: [hook(log, "block", "No.")] }] });
	await run.it.backend.send(id, { text: "Two", files: [] });
	go();
	await run.it.rests(id);
	expect(read(log).map(({ prompt }) => prompt)).toEqual(["One", "Two"]);
	expect(said(run.it.models.requests[1])).toContain("Two\\n\\n[Added by a hook: Added.]");
});

test("without hooks nothing is started, asked or waited for", async () => {
	const { commands, ran } = runner();
	const it = await kit([call("edit"), done], [tool("edit")], { commands });
	put(ofProject(it.folder), {});
	const id = await it.start("Go");
	await it.rests(id);
	expect(await it.rows(id)).toEqual(["message: Go", "edit done: edit is done", "text: Done."]);
	expect(ran).toEqual([]);
});

test("a file: what Arbor doesn't know is named and passed over, and commands are shown as they are", async () => {
	const one = { type: "command", command: "npm test" };
	const { hooks, odd } = parseHooks(JSON.stringify({
		model: "x",
		hooks: {
			SessionStart: [{ hooks: [one] }],
			Stop: [{ hooks: [{ ...one, timeout: 5, async: true }, { ...one, shell: "cmd" }, { type: "prompt", prompt: "x" }, { ...one, args: ["a"] }, { type: "command" }] }],
			PreToolUse: [{ matcher: "(", hooks: [one] }, { matcher: "mcp__.*", hooks: [one] }, { matcher: "Edit, Write", hooks: [one] }],
		},
	}));
	expect(hooks.map(({ event, seconds }) => `${event} ${seconds}`)).toEqual(["Stop 5", "PreToolUse 60", "PreToolUse 60"]);
	const [, mcp, names] = hooks;
	expect([["mcp__a__b"], ["Edit"], ["edit", "Write"]].map((tool) => mcp.fits(tool))).toEqual([true, false, false]);
	expect([["mcp__a__b"], ["NotebookEdit"], ["edit_invoice"], ["write"], ["change", "edit"]].map((tool) => names.fits(tool)))
		.toEqual([false, false, false, true, true]);
	const all = odd.join("; ");
	for (const part of ['the field "model"', 'the event "SessionStart"', 'the field "async"', 'the type "prompt"', 'its field "args"', 'its shell "cmd"', "without a command", 'the matcher "("'])
		expect(all).toContain(part);
	expect(parseHooks("{").odd[0]).toContain("isn't valid JSON");
	expect(parseHooks("[]").odd[0]).toContain("all of it");

	const { commands } = runner();
	const it = await kit([done], [], { commands });
	put(ofProject(it.folder), { Nothing: [], Stop: [{ hooks: [{ type: "command", command: `echo ok${" ".repeat(300)}& \u202Eevil` }] }] });
	const id = await it.start("Go");
	const { ask } = await it.waits(id);
	expect(ask?.type === "question" && ask.question).toContain("Stop: echo ok[300 spaces]& \\u{202e}evil");
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
	await it.rests(id);
	expect((await notes(it, id))[0]).toContain('passes over some of');
});

/** Hooks without a process: `hold` keeps each run until the test lets it go on, `answers` is what they print. */
function quick({ hold = false, answers = (_: { prompt?: string; hook_event_name: string }) => "" as object | string } = {}) {
	const seen: string[] = [];
	const holds: (() => void)[] = [];
	const commands: CommandRunner = {
		shell: async () => "bash",
		run: async (_, { input }) => {
			const fields = JSON.parse(input);
			seen.push(fields.prompt ?? fields.hook_event_name);
			if (hold) await new Promise<void>((go) => holds.push(go));
			const bad = String(fields.prompt).includes("BAD");
			const out = answers(fields);
			return { code: bad ? 2 : 0, late: false, out: typeof out === "string" ? out : JSON.stringify(out), error: bad ? "No BAD words." : "" };
		},
	};
	return { commands, seen, holds };
}
const guard = [{ hooks: [{ type: "command", command: "guard" }] }];
async function guarded(turns: Turns, events: string[], given: ReturnType<typeof quick>, message = "Go", tools = [tool("edit")]) {
	const it = await kit(turns, tools, { commands: given.commands });
	put(ofProject(it.folder), Object.fromEntries(events.map((event) => [event, guard])));
	const id = await it.start(message);
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
	return { it, id, edit: tools[0] };
}
const takeBack = async (it: Kit, id: string) => it.backend.unqueue(id, (await it.info(id)).queued[0].id);

test("a message taken back while a hook looks at it takes the verdict along: the next one is looked at itself", async () => {
	for (const [first, second] of [["fine", "BAD"], ["BAD", "fine"]]) {
		const given = quick({ hold: true });
		const { it, id } = await guarded([done, done], ["UserPromptSubmit"], given, first);
		await it.backend.send(id, { text: second, files: [] });
		await until(() => given.seen.length === 1);
		expect(await takeBack(it, id)).toEqual({ text: first, files: [] });
		given.holds[0]();
		await until(() => given.seen.length === 2);
		given.holds[1]();
		await it.rests(id);
		expect(given.seen).toEqual([first, second]);
		expect(it.models.requests).toHaveLength(second === "BAD" ? 0 : 1);
		expect(JSON.stringify(it.models.requests)).not.toContain("BAD");
	}
});

test("a turn whose only message was taken back ends without a word, and the model isn't asked", async () => {
	const given = quick({ hold: true });
	const { it, id } = await guarded([done], ["UserPromptSubmit"], given);
	await until(() => given.seen.length === 1);
	await takeBack(it, id);
	given.holds[0]();
	expect((await it.rests(id)).state).toBe("idle");
	// The same while the question about new hooks stands.
	const open = await kit([done], [], { commands: given.commands });
	put(ofProject(open.folder), { PostToolUse: guard });
	const other = await open.start("Go");
	const { id: item } = await open.waits(other);
	await takeBack(open, other);
	await open.backend.answer(other, item, { type: "question", text: "Not now" });
	expect((await open.rests(other)).state).toBe("idle");
	expect([...it.models.requests, ...open.models.requests]).toEqual([]);
	expect(await notes(it, id)).toEqual([]);
});

test("a hook says no in each form that Claude Code knows", async () => {
	const all = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop"];
	const block = { decision: "block", reason: "Not this one." };
	const only = (event: string, answer: object) => quick({ answers: ({ hook_event_name }) => (hook_event_name === event ? answer : "") });
	const before = await guarded([call("edit"), done], all, only("PreToolUse", block));
	await before.it.rests(before.id);
	expect(before.edit.ran).toHaveLength(0);
	expect(said(before.it.models.requests[1])).toContain("Not this one.");
	const after = await guarded([call("edit"), done], all, only("PostToolUse", { ...block, hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: "Tabs, please." } }));
	await after.it.rests(after.id);
	expect(said(after.it.models.requests[1])).toContain("[A hook says: Not this one.\\nTabs, please.]");
	const prompt = await guarded([done], all, only("UserPromptSubmit", block));
	expect((await prompt.it.rests(prompt.id)).state).toBe("failed");
	expect(prompt.it.models.requests).toHaveLength(0);
	const end = await guarded(Array(5).fill(done), all, only("Stop", block));
	await end.it.rests(end.id);
	expect(end.it.models.requests).toHaveLength(4);
	// "Go no further": the call isn't made, or its result stays, and the turn ends. At the end that is no reason to go on.
	const halt = { continue: false, stopReason: "Enough for today." };
	for (const event of ["PreToolUse", "PostToolUse"]) {
		const { it, id, edit } = await guarded([call("edit"), done], all, only(event, halt));
		expect((await it.rests(id)).state).toBe("failed");
		expect([edit.ran.length, it.models.requests.length]).toEqual([event === "PreToolUse" ? 0 : 1, 1]);
		expect((await it.rows(id)).at(-1)).toBe("note: A hook ended the turn: Enough for today.");
	}
	const ends = await guarded([done, done], all, only("Stop", { ...halt, ...block }));
	expect((await ends.it.rests(ends.id)).state).toBe("idle");
	expect(ends.it.models.requests).toHaveLength(1);
});

test("what a hook answers and Arbor doesn't know: a guard asks, of another one the chat says it, and the model never reads it", async () => {
	for (const answer of [{ decision: "stop" }, { verdict: "no" }, { hookSpecificOutput: { updatedInput: { path: "b" } } }, { hookSpecificOutput: { permissionDecision: "never" } }, { hookSpecificOutput: "no" }, '{"decision":']) {
		const { it, id, edit } = await guarded([call("edit"), done], ["PreToolUse"], quick({ answers: () => answer }));
		const { item, why, again } = await approval(it, id);
		expect(why.join()).toMatch(/^A guard could not do its work: it answered what Arbor doesn't know: .+\nguard$/);
		expect(again).not.toBeNull();
		expect(edit.ran).toHaveLength(0);
		await it.backend.answer(id, item, yes);
		await it.rests(id);
	}
	const told = await guarded([done], ["UserPromptSubmit"], quick({ answers: () => ({ verdict: "no", systemMessage: "Look at the clock.", suppressOutput: true }) }));
	await told.it.rests(told.id);
	expect(await notes(told.it, told.id)).toEqual([
		"note: A hook says: Look at the clock.",
		'note: Arbor passes over some of what a hook of UserPromptSubmit answered, `guard`: the field "verdict".',
	]);
	expect(said(told.it.models.requests[0])).not.toMatch(/verdict|clock/);
	const more = await guarded([done], ["UserPromptSubmit"], quick({ answers: () => ({ continue: true, hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "It is Friday." } }) }));
	await more.it.rests(more.id);
	expect(said(more.it.models.requests[0])).toContain("[Added by a hook: It is Friday.]");
	expect(await notes(more.it, more.id)).toEqual([]);
});

test("what waited when a turn failed goes in with the next one, after a hook has looked at it, and begins none by itself", async () => {
	const given = quick();
	let go = () => {};
	const wait = new Promise<void>((end) => (go = end));
	const { it, id } = await guarded([{ fail: new ModelError("credit", "No credit."), wait }, done], ["UserPromptSubmit"], given, "One");
	await until(() => it.models.requests.length === 1);
	await it.backend.send(id, { text: "Two", files: [] });
	go();
	expect((await it.rests(id)).queued.map(({ text }) => text)).toEqual(["Two"]);
	await sleep(50);
	expect([given.seen, it.models.requests.length]).toEqual([["One"], 1]);
	await it.backend.send(id, { text: "Three", files: [] });
	await it.rests(id);
	expect(given.seen).toEqual(["One", "Two", "Three"]);
	expect(said(it.models.requests[1])).toMatch(/Two.*Three/);
	expect(it.copies.filter((what) => what.startsWith("make"))).toHaveLength(3);
});

test("in Bypass hooks run without a question, also changed ones, and no yes is kept: Auto asks as before", async () => {
	const { it, look, log, change, question } = await withScript([call("look"), done, call("look"), done]);
	const allowed = join(it.data, "hooks-allowed.json");
	const id = await it.start("Go", { asking: "bypass" });
	await it.rests(id);
	change();
	await it.backend.send(id, { text: "Go", files: [] });
	await it.rests(id);
	expect([look.ran.length, read(log).length, new Set(read(log)).size]).toEqual([2, 2, 2]);
	expect((await it.tools(id)).some(({ tool }) => tool === "hooks")).toBe(false);
	expect(existsSync(allowed) ? JSON.parse(readFileSync(allowed, "utf8")) : {}).toEqual({});
	const auto = await it.start("Go");
	expect((await question(auto)).text).toContain("are new to you or were changed");
	expect(read(log)).toHaveLength(2);
	await it.backend.stop(auto);
	await it.rests(auto);
	// The same session, back in Auto.
	await it.backend.change(id, { asking: "auto" });
	await it.backend.send(id, { text: "Go", files: [] });
	await question(id);
	expect(read(log)).toHaveLength(2);
});

test("a switch to Bypass answers the question of that session alone, and a no from before still counts", async () => {
	const { it, look, log, question, answer } = await withScript([call("look"), done, call("look"), done, done]);
	const allowed = join(it.data, "hooks-allowed.json");
	const [id, other] = [await it.start("Go"), await it.start("Go")];
	await question(id);
	await question(other);
	await it.backend.change(id, { asking: "bypass" });
	await it.rests(id);
	expect([look.ran.length, read(log).length]).toEqual([1, 1]);
	expect(existsSync(allowed) ? JSON.parse(readFileSync(allowed, "utf8")) : {}).toEqual({});
	await answer(other, (await question(other)).item, "Not now");
	await it.rests(other);
	await it.backend.change(other, { asking: "bypass" });
	await it.backend.send(other, { text: "Go", files: [] });
	await it.rests(other);
	expect(read(log)).toHaveLength(1);
});

test("a project's guard that nobody said yes to and that fails holds nothing up in Bypass: the chat says so once", async () => {
	const broken = hook(newLog(), "fail", "Cannot find module x");
	const edit = tool("edit");
	const { commands } = runner();
	const it = await kit([call("edit"), call("edit"), done, call("edit"), done], [edit], { commands });
	put(ofProject(it.folder), { PreToolUse: [{ hooks: [broken] }] });
	const id = await it.start("Go", { asking: "bypass" });
	await it.rests(id);
	expect(edit.ran).toHaveLength(2);
	const told = await notes(it, id);
	expect([told.length, told[0].includes("Cannot find module x")]).toEqual([1, true]);
	// The user's own file is theirs without a yes.
	put(join(it.data, "hooks.json"), { PreToolUse: [{ hooks: [broken] }] });
	await it.backend.send(id, { text: "Go", files: [] });
	expect((await approval(it, id)).why).toHaveLength(1);
	expect(edit.ran).toHaveLength(2);
});

test("while the kept Bypass is still being read, no question about hooks comes, nor about one that fails", async () => {
	const same = madeUpSecrets(new Map());
	const broken = hook(newLog(), "fail", "Cannot find module x");
	const edit = tool("edit");
	const { commands } = runner();
	const one = await kit([], [], { secrets: same });
	put(ofProject(one.folder), { PreToolUse: [{ hooks: [broken] }] });
	const id = await one.start(undefined, { asking: "bypass" });
	await until(() => existsSync(join(one.data, "bypass.json")));
	await one.engine.close();
	let comes = () => {};
	const key = new Promise<void>((done) => (comes = done));
	const it = await kit([call("edit"), done], [edit], { data: one.data, commands, secrets: { ...same, unsealed: async (...of) => (await key, same.unsealed(...of)) } });
	await it.backend.send(id, { text: "Go", files: [] });
	await sleep(200);
	expect([(await it.info(id)).state, edit.ran.length]).toEqual(["working", 0]);
	comes();
	await it.rests(id);
	expect([edit.ran.length, (await it.info(id)).asking]).toEqual([1, "bypass"]);
});

test("an answer about hooks counts for what it says when the user chooses Bypass in the same moment", async () => {
	for (const said of ["Run them", "Not now"]) {
		const { it, log, question, answer } = await withScript([call("look"), done, call("look"), done]);
		const id = await it.start("Go");
		const { item } = await question(id);
		await Promise.all([answer(id, item, said), it.backend.change(id, { asking: "bypass" })]);
		await it.rests(id);
		const ran = said === "Run them" ? 1 : 0;
		expect(read(log)).toHaveLength(ran);
		// Auto has the yes as well, and the no: nobody is asked again.
		await it.backend.change(id, { asking: "auto" });
		await it.backend.send(id, { text: "Go", files: [] });
		await it.rests(id);
		expect(read(log)).toHaveLength(ran * 2);
	}
});
