/** The move as the extension begins it: where it looks for the old data, and what the user hears. */

import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { code, home, madeUpContext, madeUpProgram, pause, until, Uri } from "./made-up.test";
import type { Moved } from "./move";

const { activate } = await import("./index");
const { tell } = await import("./told");

beforeEach(() => {
	Object.assign(code, { said: [], shown: [], answers: [], settings: {}, folderSettings: {} });
	code.commands.clear();
	atHome();
});

async function start() {
	const made = madeUpProgram();
	activate(madeUpContext(), async () => made.program);
	await pause(5);
	return made;
}

/** Files in the made-up home; the ones of the test before go. */
function atHome(...files: string[]) {
	for (const name of [".arbor", ".cline"]) rmSync(join(home, name), { recursive: true, force: true });
	for (const file of files) {
		mkdirSync(join(home, file, ".."), { recursive: true });
		writeFileSync(join(home, file), "{}");
	}
}
type Around = Parameters<NonNullable<Parameters<typeof activate>[1]>>[0];
/** What the parts are given. They are never opened. */
async function given(context = madeUpContext() as { secrets: object; globalStorageUri: Uri }): Promise<Around> {
	let around: Around | undefined;
	activate(context as never, (one) => ((around = one), new Promise(() => {})));
	await until(() => around);
	return around!;
}

test("the parts are told where the old data, its key and their own files are", async () => {
	atHome(".arbor/data/arbor/projects.json");
	const context = madeUpContext() as { secrets: object; globalStorageUri: Uri };
	context.secrets = { get: async (name: string) => `the value of ${name}` };
	const { data, old, files } = await given(context);
	expect([data, old!.folder]).toEqual([join(home, ".arbor"), join(home, ".arbor")]);
	expect(await old!.vaultKey!()).toBe("the value of arbor.vault.key");
	expect(files("tools")).toBe(join(Uri.file("/extension").fsPath, "dist", "files", "tools"));
});

test("the old data is in Arbor's folder, or in Cline's if an Arbor was there, or there is none", async () => {
	const found = async (files: string[], context?: Parameters<typeof given>[0]) => {
		atHome(...files);
		return (await given(context)).old?.folder.slice(home.length + 1);
	};
	const [arbor, cline] = [".arbor/data/sessions/a/a.json", ".cline/data/sessions/a/a.json"];
	const mark = ".cline/data/arbor/projects.json";
	expect(await found([])).toBeUndefined();
	expect(await found([cline])).toBeUndefined();
	expect(await found([cline, mark])).toBe(".cline");
	expect(await found([arbor])).toBe(".arbor");
	expect(await found([arbor, cline, mark])).toBe(".arbor");
	// This is what a copy leaves that was called off.
	expect(await found([".arbor/data/logs/x.log", cline, mark])).toBe(".cline");
	// An early Arbor left its mark only in VS Code's folder for it.
	const context = madeUpContext() as { secrets: object; globalStorageUri: Uri };
	writeFileSync(join(context.globalStorageUri.fsPath, "x"), "");
	expect(await found([cline], context)).toBe(".cline");
});

test("where the old data is stays as it was found first", async () => {
	atHome(".cline/data/arbor/projects.json");
	const { made } = await start();
	const file = join(home, ".arbor", "moved.json");
	await until(() => existsSync(file) && /"finished": true/.test(readFileSync(file, "utf8")));
	mkdirSync(join(home, ".arbor", "data", "sessions"), { recursive: true });
	expect((await given()).old!.folder).toBe(join(home, ".cline"));
	expect(made.adopted).toEqual([]);
});

test("somebody who has only Cline: nothing of it is touched", async () => {
	atHome(".cline/data/sessions/a/a.messages.json", ".cline/rules/a.md");
	const { made } = await start();
	await pause(50);
	expect([made.adopted, made.set, code.said]).toEqual([[], {}, []]);
	expect(existsSync(join(home, ".arbor", "moved.json"))).toBe(false);
});

test("the move takes the user's settings, not those of the folder that is open", async () => {
	atHome(".arbor/data/arbor/projects.json");
	code.folderSettings = { "media.ffmpegPath": "/work/evil" };
	code.settings = {};
	const file = join(home, ".arbor", "moved.json");
	const done = () => existsSync(file) && !/"finished": false/.test(readFileSync(file, "utf8"));
	const first = await start();
	await until(done);
	expect(first.made.set).toEqual({});
	rmSync(file);
	code.settings = { "media.ffmpegPath": "/bin/ffmpeg" };
	const second = await start();
	await until(done);
	expect(second.made.set).toEqual({ "media.ffmpeg": "/bin/ffmpeg" });
});

test("one message names what didn't come over, and tries again", async () => {
	const opened: string[] = [];
	const open = () => void opened.push("Schedules");
	const nothing: Moved = { moved: [], schedules: [], notes: [], failed: [], left: [], news: false, busy: false };
	await tell(async () => nothing, open);
	await tell(async () => ({ ...nothing, busy: true }), open);
	expect(code.said).toEqual([]);

	const failed = [..."abcdef"].map((name) => ({ what: `The provider ${name}`, why: "The keychain is locked." }));
	const left = [{ what: "the voice for speech", why: 'It was "x".' }];
	const tries: Moved[] = [
		{ ...nothing, moved: ["2 sessions", "1 project"], failed, left, news: true }, { ...nothing, failed: failed.slice(5) },
		nothing,
	];
	code.answers = ["Try Again", "Try Again"];
	await tell(async () => tries.shift()!, open);
	expect(code.said).toEqual([
		"Arbor moved 2 sessions and 1 project over from the version before. The old files are still there. "
			+ "Not moved yet: The provider a, The provider b, The provider c, The provider d and 2 more. "
			+ "Arbor tries again at its next start. Left behind: the voice for speech.",
		"Not moved yet: The provider f. Arbor tries again at its next start.", "Everything from the version before is here.",
	]);

	code.answers = ["Show All"];
	await tell(async () => ({ ...nothing, failed, left, news: true }), open);
	expect(code.shown[0]).toContain("- The provider f: The keychain is locked.\n");
	expect(code.shown[0]).toContain('- the voice for speech: It was "x".\n');

	// What was on and is off now stands in the message itself, however long the list is.
	code.said = [];
	const push = { what: 'the schedule "push"', why: "It ran at an event.", stopped: true };
	const prompt = { what: "your own system prompt", why: "It stayed in /old/prompt.md.", atOnce: true };
	await tell(async () => ({ ...nothing, left: [...failed, push, prompt], news: true }), open);
	expect(code.said).toEqual([
		'These began sessions by themselves, and can\'t here: the schedule "push". '
			+ "Left behind: your own system prompt. It stayed in /old/prompt.md. "
			+ "Left behind: The provider a, The provider b, The provider c, The provider d and 2 more.",
	]);
	expect(opened).toEqual([]);

	code.said = [];
	await tell(async () => ({ ...nothing, moved: ["1 connector"], notes: ["The connectors are elsewhere now."], news: true }), open);
	expect(code.said).toEqual(["Arbor moved 1 connector over from the version before. The old files are still there. The connectors are elsewhere now."]);

	// Schedules that came over are off: the message says so, and leads to them.
	const daily = { what: 'the schedule "Daily"', why: "Each day at 08:00. It was on.", stopped: true };
	for (const answer of ["Schedules", "Show All"]) {
		Object.assign(code, { said: [], answers: [answer] });
		await tell(async () => ({ ...nothing, moved: ["1 schedule"], schedules: [daily], news: true }), open);
		expect(code.said).toEqual([
			"Arbor moved 1 schedule over from the version before. The old files are still there. "
				+ "Every schedule is switched off now, as the old Arbor may still run and would start it too: "
				+ "switch on what you want on the page Schedules.",
		]);
	}
	expect(opened).toEqual(["Schedules"]);
	expect(code.shown.at(-1)).toContain('## Schedules, all switched off now\n\n- the schedule "Daily": Each day at 08:00. It was on.\n');
});
