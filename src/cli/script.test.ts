import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { madeUpProgram, MadeUpScreen, madeUpSession, type MadeUpProgram, type Played, tempFolder } from "../testing";
import { version } from "../package.json";
import { main } from "./main";

async function run(program: MadeUpProgram, args: string[], { piped = "", env = {}, stop = new AbortController() }: { piped?: string | null; env?: Record<string, string>; stop?: AbortController } = {}) {
	const { input } = new MadeUpScreen();
	input.isTTY = false;
	let out = "";
	let beside = "";
	let closed = 0;
	let ends: boolean | null = null; // Whether the program was told that it ends after this.
	const ended = main(args, async (once) => ((ends = once), { program, close: async () => void closed++ }), {
		input, output: { write: (text: string) => ((out += text), true) } as never, errors: { write: (text) => (beside += text) }, env, signal: stop.signal, files: "",
	});
	if (piped !== null) {
		if (piped) input.emit("data", piped);
		input.emit("end");
	}
	return { code: await ended, out, beside, closed, ends };
}

const asks: Played = async ({ ask, text }) => {
	const answer = await ask({ title: "Run a command", detail: "npm test", detailKind: "command", ask: { type: "approval", why: ["Runs it"], again: "for npm" } });
	await text(answer.type === "approval" && answer.yes ? "It ran." : "It did not run.");
};

/** Before that the script answers nothing. */
const messageIsIn = () => new Promise((done) => setTimeout(done, 5));

describe("arbor -p", () => {
	test("prints the answer after the last step only, the way beside it", async () => {
		const program = madeUpProgram([async ({ text, tool }) => {
			await text("Let me look.");
			tool({ title: "Read a.ts", state: "done" });
			await text("It is **fine**.");
		}]);
		const { code, out, beside, closed, ends } = await run(program, ["-p", "look", "-C", "/work"], { piped: "from the pipe\n" });
		expect(out).toBe("It is **fine**.\n");
		expect(beside).toContain("· Read a.ts\n");
		expect(beside).toContain("arbor -r made-");
		expect(program.calls[1][2]).toEqual({ text: "look\n\nfrom the pipe", files: [] });
		expect([code, closed, ends]).toEqual([0, 1, true]);
	});

	test("JSON lines: the session, each item once when it is over, the end", async () => {
		const { out, code } = await run(madeUpProgram([async ({ text, tool }) => {
			const step = tool({ title: "a" });
			step.more("output");
			step.set({ state: "done" });
			await text("Good.");
		}]), ["-p", "--json", "go"]);
		const lines = out.trim().split("\n").map((line) => JSON.parse(line));
		expect(lines.map(({ type, item }) => item?.type ?? type)).toEqual(["session", "message", "tool", "text", "end"]);
		expect(lines[2].item).toMatchObject({ state: "done", output: "output" });
		expect(lines[4]).toMatchObject({ state: "idle", answer: "Good.", refused: [], usage: { prompt: 1000 } });
		expect(code).toBe(0);
	});

	test("what would ask is refused, and allowed only by its exact text", async () => {
		const refused = await run(madeUpProgram([asks]), ["-p", "go"]);
		expect([refused.code, refused.out]).toEqual([3, "It did not run.\n"]);
		expect(refused.beside).toContain('--allow "npm test"');
		const { out } = await run(madeUpProgram([asks]), ["-p", "go", "--json"]);
		expect(out).toContain('"refusedBy":"nobody"');
		expect((await run(madeUpProgram([asks]), ["-p", "go", "--allow", "npm"])).code).toBe(3);
		const allowed = await run(madeUpProgram([asks]), ["-p", "go", "--allow", "npm test"]);
		expect([allowed.code, allowed.out]).toEqual([0, "It ran.\n"]);
	});

	test("a guard that is held back: --allow is no yes to its call, and what is held back is said", async () => {
		const why = "A guard you agreed to doesn't run: it was changed since your yes.\nnode check.js";
		const held: Played = async ({ ask, text }) => {
			const answer = await ask({ title: "Run a command", detail: "npm test", detailKind: "command", ask: { type: "approval", why: [why], again: null, inPerson: true } });
			await text(answer.type === "approval" && answer.yes ? "It ran." : "It did not run.");
		};
		const { code, out, beside } = await run(madeUpProgram([held]), ["-p", "go", "--allow", "npm test"]);
		expect([code, out]).toEqual([3, "It did not run.\n"]);
		expect(beside).toContain("--allow can't: npm test\n  A guard you agreed to doesn't run: it was changed since your yes. node check.js\n");
		expect(beside).not.toContain("says yes to it");
	});

	test("questions, secrets and sub sessions don't hold it up", async () => {
		const answers: unknown[] = [];
		const { code } = await run(madeUpProgram([async ({ sub, ask }) => {
			answers.push(await ask({ title: "q", ask: { type: "question", question: "Which?", options: [] } }));
			await sub("helper", async (its) => void answers.push(await its.ask({ title: "s", ask: { type: "secret", name: "k", why: "" } })));
			answers.push(await ask({ title: "u", ask: { type: "use", name: "k", label: "Co-op", kind: "key", about: "", fields: ["value"], who: "the connector k", at: null, each: true } }));
		}]), ["-p", "go", "--allow", "u"]);
		expect(answers).toMatchObject([{ type: "question" }, { type: "secret", value: null }, { type: "use", yes: false }]);
		expect(code).toBe(3);
	});

	test("a question that goes away before its answer is no failure, each that comes at the same step is answered; another error is one", async () => {
		const answers: string[] = [];
		let taken: (() => void) | null = null;
		const program = (wrong = "") => madeUpProgram([async ({ tool, text }) => {
			const approval = { type: "approval" as const, why: [], again: null };
			await messageIsIn();
			const step = tool({ title: "gone", state: "waits", ask: approval });
			step.set({ state: "running", ask: null });
			await new Promise((done) => setImmediate(done));
			for (const ask of [approval, { type: "question" as const, question: "Which?", options: [] }]) {
				const answered = new Promise<void>((done) => (taken = done));
				step.set({ title: "asked", state: "waits", ask });
				await answered;
				step.set({ state: "running", ask: null });
			}
			step.set({ state: "done" });
			await text("Good.");
		}], { backend: { answer: async (_: string, __: number, { type }: { type: string }) => {
			if (!taken) throw new Error("Nothing waits for this answer any more.");
			if (wrong) throw new Error(wrong);
			answers.push(type);
			taken();
		} } });
		const { code, out, beside } = await run(program(), ["-p", "go"]);
		expect([code, out, answers]).toEqual([3, "Good.\n", ["approval", "question"]]);
		expect(beside).not.toContain("gone");
		const failed = await run(program("The disk is full."), ["-p", "go"]);
		expect([failed.code, failed.beside.includes("The disk is full.")]).toEqual([1, true]);
	});

	test("a stop in the step between a question and its answer ends the run as stopped", async () => {
		const stop = new AbortController();
		const program = madeUpProgram([async ({ tool, stopped }) => {
			const step = tool({ title: "npm test" });
			await messageIsIn();
			// As in the engine: a stop takes the question back at once.
			stopped.addEventListener("abort", () => step.set({ state: "stopped", ask: null }));
			step.set({ state: "waits", ask: { type: "approval", why: [], again: null } });
			stop.abort();
			await new Promise((done) => setTimeout(done, 20));
		}]);
		const { code, out, beside } = await run(program, ["-p", "--json", "go"], { stop });
		expect(code).toBe(130);
		expect(JSON.parse(out.trim().split("\n").at(-1)!)).toMatchObject({ type: "end", state: "stopped", refused: [] });
		expect(beside).not.toContain("Nothing waits");
		expect(program.calls.map(([name]) => name)).toEqual(["create", "send", "stop"]);
	});

	test("Bypass is the option's alone: not the environment's, not an earlier run's, not another session's", async () => {
		const program = madeUpProgram([asks, asks]);
		program.list.push(madeUpSession({ id: "was", state: "idle", asking: "bypass" }));
		await run(program, ["-p", "go", "-r", "was"], { env: { ARBOR_BYPASS: "1" } });
		expect(program.calls[0]).toEqual(["change", "was", { asking: "auto" }]);
		await run(program, ["-p", "go", "-r", "was", "--bypass"]);
		expect(program.calls.filter(([name]) => name === "change")[1]).toEqual(["change", "was", { asking: "bypass" }]);
		// Going on with one in Secure doesn't end that, and any script can begin one.
		const third = madeUpProgram([asks, asks]);
		third.list.push(madeUpSession({ id: "tight", state: "idle", asking: "secure" }));
		await run(third, ["-p", "go", "-r", "tight"], { env: { ARBOR_SESSION: "tight" } });
		expect(third.calls[0]).toEqual(["change", "tight", { asking: "secure" }]);
		await run(third, ["-p", "go", "--secure"]);
		expect(third.calls.find(([name]) => name === "create")?.[1]).toMatchObject({ asking: "secure" });
		for (const args of [["-p", "go", "--bypass"], ["-p", "go", "--allow", "x"], ["web"]]) {
			const { code, beside } = await run(madeUpProgram([]), args, { env: { ARBOR_SESSION: "one" } });
			expect(code).toBe(2);
			expect(beside).toContain("only the user can");
		}
	});

	test("failing, stopping and wrong use have codes of their own", async () => {
		const failing = await run(madeUpProgram([async () => { throw new Error("The server is gone."); }]), ["-p", "go"]);
		expect(failing.code).toBe(1);
		expect(failing.beside).toContain("× The server is gone.");
		const stop = new AbortController();
		const stopped = await run(madeUpProgram([({ stopped }) => new Promise((done) => {
			stopped.addEventListener("abort", () => done());
			stop.abort();
		})]), ["-p", "go"], { stop });
		expect(stopped.code).toBe(130);
		expect((await run(madeUpProgram([]), ["-p"])).code).toBe(2);
		expect((await run(madeUpProgram([]), ["go"])).beside).toContain("needs a terminal");
		expect((await run(madeUpProgram([]), ["-p", "go", "-r", "none"])).code).toBe(1);
	});

	test("a session whose message never got in doesn't stay, but one that was there before does", async () => {
		const none = madeUpProgram([], { backend: { create: async () => {
			const info = madeUpSession({ id: "empty", model: null });
			none.list.push(info);
			return info;
		} } });
		const { code, beside } = await run(none, ["-p", "go"]);
		expect(code).toBe(1);
		expect(beside).toContain("No model is set up yet");
		expect(none.list).toEqual([]);

		const closed = madeUpProgram([], { backend: { open: async () => {
			throw new Error("The disk is full.");
		} } });
		expect((await run(closed, ["-p", "go"])).code).toBe(1);
		expect(closed.list).toEqual([]);

		const unsent = madeUpProgram([]); // Without a turn it takes no message.
		unsent.list.push(madeUpSession({ id: "before" }));
		expect((await run(unsent, ["-p", "go"])).code).toBe(1);
		expect((await run(unsent, ["-p", "go", "-r", "before"])).code).toBe(1);
		expect(unsent.list.map(({ id }) => id)).toEqual(["before"]);
	});

	test("an open pipe that never says anything holds up nothing", async () => {
		expect((await run(madeUpProgram([({ text }) => text("Yes.")]), ["-p", "go"], { piped: null })).out).toBe("Yes.\n");
	});

	test("much input goes as a file", async () => {
		const kept: string[] = [];
		const program = madeUpProgram([async () => {}], { backend: { keepFile: async (name: string, base64: string) => (kept.push(atob(base64)), `/kept/${name}`) } });
		await run(program, ["-p", "count"], { piped: "x".repeat(60_000) });
		expect(kept[0]).toHaveLength(60_000);
		expect(program.calls[1][2]).toEqual({ text: "count\n\nThe input is in the file /kept/input.txt.", files: [] });
	});
});

test("arbor -p names a broken file of settings and goes on, and one of providers as the reason when it has no model", async () => {
	const program = madeUpProgram([async ({ text }) => text("Good.")]);
	program.backend.settings = async () => Promise.reject(new Error("Arbor can't read settings.json"));
	expect(await run(program, ["-p", "go"])).toMatchObject({ code: 0, out: "Good.\n" });
	program.backend.providers = async () => Promise.reject(new Error("Arbor can't read providers.json"));
	program.backend.create = async () => program.list[program.list.push(madeUpSession({ id: "none", model: null })) - 1];
	const { code, beside } = await run(program, ["-p", "go"]);
	expect([code, beside]).toEqual([1, "Arbor can't read settings.json\nArbor can't read providers.json\n"]);
});

test("arbor sessions and arbor providers", async () => {
	const program = madeUpProgram([]);
	program.list.push(madeUpSession({ id: "a", title: "First\nthing", updated: Date.now() - 7_200_000, folder: "/work", state: "idle" }), madeUpSession({ id: "bcd", title: "Second", updated: Date.now(), state: "waitsForYou" }));
	const { out } = await run(program, ["sessions"]);
	expect(out).toMatch(/^bcd  Second +waits for you · now\na    First thing +2 h ago · \/work\n$/);
	expect(JSON.parse((await run(program, ["sessions", "--json"])).out)).toHaveLength(2);
	expect((await run(program, ["providers"])).out).toBe("Made up  made-up · http://made.up/v1\n  made-up/small\n");
	expect((await run(program, ["--version"])).code).toBe(0);
});

test("arbor news: every version, the newest at the end, without the program", async () => {
	const { out, ends } = await run(madeUpProgram([]), ["news"]);
	const versions = [...out.matchAll(/^(\d+\.\d+\.\d+)  \d{4}-\d\d-\d\d$/gm)].map(([, version]) => version);
	expect([versions.at(-1), versions.length > 3, out.includes("**"), ends]).toEqual([version, true, false, null]);
	expect((await run(madeUpProgram([]), ["news", "today"])).code).toBe(2);
});

test("arbor save: the chat as a file, under the session's name or a given one, never in another file's place", async () => {
	const folder = tempFolder();
	const program = madeUpProgram([], { backend: { chatFile: async (id: string, as: string) => {
		if (id === "bad") throw new Error("The disk is broken.");
		return { name: "Mend it.md", text: as === "markdown" ? "# Mend it\n" : as };
	} } });
	program.list.push(...["abc", "abd", "bad"].map((id) => madeUpSession({ id })));
	const save = (...args: string[]) => run(program, ["save", ...args, "-C", folder]);
	expect(await save("abc")).toMatchObject({ code: 0, out: `${join(folder, "Mend it.md")}\n`, ends: true });
	const again = await save("abc");
	expect([again.code, again.beside]).toEqual([1, `There is a ${join(folder, "Mend it.md")} already: give another name.\n`]);
	expect((await save("abd", "other.md")).code).toBe(0);
	for (const [name, as] of [["a.html", "html"], ["b.HTM", "html"], ["c.txt", "text"]]) {
		expect((await save("abd", name)).code).toBe(0);
		expect(readFileSync(join(folder, name), "utf8")).toBe(as);
		rmSync(join(folder, name));
	}
	mkdirSync(join(folder, "in"));
	expect((await save("abd", "in")).out).toBe(`${join(folder, "in", "Mend it.md")}\n`);
	expect((await save("abd", "none/there.md")).code).toBe(1);
	expect((await save("ab")).beside).toContain("Several sessions begin with");
	expect((await save("bad")).beside).toBe("The disk is broken.\n");
	expect((await save()).code).toBe(2);
	expect(readdirSync(folder).sort()).toEqual(["Mend it.md", "in", "other.md"]);
	expect(readFileSync(join(folder, "other.md"), "utf8")).toBe("# Mend it\n");
});
