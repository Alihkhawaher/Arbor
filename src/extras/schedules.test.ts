import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Args, Schedule, State, Told } from "../api";
import { madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../testing";
import { claim } from "./disk";
import { Bell } from "./notices";
import { Timetable } from "./schedules";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (text: string) => new Date(text).getTime();

/** A program that has been running for a while, whose clock the test moves. All programs of a test share the clock and the sessions. */
function program(folder = tempFolder(), clock = { now: at("2026-12-24T07:30") }, host = madeUpHost({ list: [] }), once = false) {
	const timetable = new Timetable(folder, once, () => clock.now);
	timetable.start(host);
	const place = tempFolder();
	return {
		host, timetable, folder, clock, place, schedules: timetable.schedules,
		save: (more: Partial<Schedule> = {}) =>
			timetable.schedules.save({ id: "a", name: "Mail", on: true, when: "0 8 * * *", folder: place, message: { text: "Read the mail", files: [] }, ...more }),
		/** Puts the clock there and looks; gives the first messages of what began. */
		go: async (to: string | number) => {
			const before = host.started.length;
			clock.now = typeof to === "number" ? clock.now + to : at(to);
			timetable.look();
			await sleep(5);
			return host.started.slice(before).map(({ message }) => message.text);
		},
		info: async () => (await timetable.schedules.list())[0],
		rest: (state: State = "idle") => {
			for (const session of host.list) session.state = state;
		},
		stop: async () => timetable.stop(),
	};
}

test("the history hears what the user does on the page, and nothing of the model's tool", async () => {
	const { save, host, schedules, timetable, folder, stop } = program();
	const did: [string, Told[]][] = [];
	host.userDid = (what, changed) => void did.push([what, changed]);
	await save();
	await save();
	await save({ when: "0 9 * * *", mode: "plan" });
	const file = join(folder, "a.json");
	writeFileSync(file, readFileSync(file, "utf8").replace("Read the mail", "Send the mail"));
	await save({ message: { text: "Send the mail", files: [] } });
	await schedules.remove("a");
	expect(did.map(([what]) => what)).toEqual(["Added the schedule Mail", "Changed the schedule Mail", "Allowed the schedule Mail", "Removed the schedule Mail"]);
	const [[, [added]], [, [changed]], , [, [gone]]] = did;
	expect(added).toMatchObject({ kind: "schedule", name: "Mail", path: null, state: "new", before: null, removed: 0, kept: false });
	expect(changed).toMatchObject({ state: "changed", added: 2, removed: 2 });
	expect(changed.before).toContain("Each day at 08:00");
	expect(changed.after).toContain("Each day at 09:00");
	expect(changed.after).toContain("The model of the settings, Plan");
	expect(gone).toMatchObject({ state: "gone", after: null, added: 0 });
	expect(gone.before).toContain("Send the mail");
	const args = { do: "save", name: "Post", when: "0 8 * * *", message: "Look" };
	expect(await timetable.tool.run(args, madeUpContext({}, host))).toMatchObject({ ok: true });
	expect((await schedules.list()).length).toBe(1);
	expect(did.length).toBe(4);
	await stop();
});

test("at its time it begins a session of its own, from the schedule, and never in Bypass", async () => {
	const { save, go, host, info, place, rest, stop } = program();
	const files = ["/made-up/list.txt"];
	const saved = await save({ mode: "plan", asking: "bypass", message: { text: "Read the mail", files } } as Partial<Schedule>);
	expect(saved).toMatchObject({ id: "a", on: true, words: "Each day at 08:00", next: at("2026-12-24T08:00"), past: [] });
	expect(await go("2026-12-24T07:59")).toEqual([]);
	expect(await go("2026-12-24T08:00")).toEqual(["Read the mail"]);
	const [{ session, message, from }] = host.started;
	expect(JSON.parse(JSON.stringify(session))).toEqual({ title: "Mail, 2026-12-24", folder: place, mode: "plan" });
	expect(message.files).toEqual(files);
	expect(from).toEqual({ by: "schedule", id: "a", name: "Mail" });
	expect(await info()).toMatchObject({ next: at("2026-12-25T08:00"), past: [{ at: at("2026-12-24T08:00"), what: "began", session: "started-1", why: "" }] });
	rest();
	expect(await go("2026-12-24T08:01")).toEqual([]);
	expect(await go("2026-12-25T08:00")).toEqual(["Read the mail"]);
	expect(host.told.every((event) => event.type === "changed" && event.what === "schedules")).toBe(true);
	await stop();
});

test("while its last session works or waits, a time is passed over; what only runs beside it doesn't count", async () => {
	const { save, go, host, info, rest, stop } = program();
	await save({ when: "0 * * * *" });
	expect((await go("2026-12-24T08:00")).length).toBe(1);
	expect(await go("2026-12-24T09:00")).toEqual([]);
	expect((await info()).past[0]).toEqual({ at: at("2026-12-24T09:00"), what: "passed", session: "started-1", why: "" });
	rest("waitsForYou");
	expect(await go("2026-12-24T10:00")).toEqual([]);
	// Its sub session works still.
	rest("waitsForOthers");
	host.list.push(madeUpSession({ id: "sub", parent: "started-1", state: "working" }));
	expect(await go("2026-12-24T11:00")).toEqual([]);
	rest("waitsForOthers"); // A timer, or a command that was left running.
	expect((await go("2026-12-24T12:00")).length).toBe(1);
	await stop();
});

test("what was missed goes off once, a little after the start, and says for when it was", async () => {
	const first = program();
	await first.save();
	await first.stop();
	const { folder, clock, host } = first;
	clock.now = at("2026-12-27T10:00");
	const { go, info, stop } = program(folder, clock, host);
	expect(await go(0)).toEqual(["[This was for 2026-12-27 08:00, but Arbor or the computer didn't run then.]\n\nRead the mail"]);
	expect(await go(HOUR)).toEqual([]);
	expect((await info()).next).toBe(at("2026-12-28T08:00"));
	await stop();
	// By itself it doesn't look before 5 seconds are over.
	const soon = program(folder, { now: at("2026-12-29T10:00") }, host);
	await sleep(100);
	expect(host.started.length).toBe(1);
	await soon.stop();
});

test("one that is new, was off or was changed has missed nothing; another message takes nothing from it", async () => {
	const { save, go, info, rest, stop, clock } = program(undefined, { now: at("2026-12-24T09:00") });
	await save();
	expect(await go(MINUTE)).toEqual([]);
	await save({ on: false });
	expect(await info()).toMatchObject({ on: false, next: null });
	expect(await go("2026-12-26T09:00")).toEqual([]);
	await save();
	expect(await go("2026-12-26T10:00")).toEqual([]);
	expect((await go("2026-12-27T08:00")).length).toBe(1);
	rest();
	await save({ when: "30 9 * * *" });
	expect(await go("2026-12-27T09:00")).toEqual([]);
	// 09:30 has come and not gone off yet when the user changes the message.
	clock.now = at("2026-12-27T09:30") + 300;
	await save({ when: "30 9 * * *", message: { text: "Only what is new", files: [] } });
	expect(await go(0)).toEqual(["Only what is new"]);
	await stop();
});

test("once: then it is off, and can be set anew", async () => {
	const { save, go, info, rest, stop } = program();
	await expect(save({ when: at("2026-12-24T07:30") })).rejects.toThrow("over already");
	await save({ when: at("2026-12-24T07:45") });
	expect((await go("2026-12-24T07:45")).length).toBe(1);
	expect(await info()).toMatchObject({ on: false, next: null, past: [{ what: "began" }] });
	rest();
	expect(await go("2026-12-25T07:45")).toEqual([]);
	await expect(save({ when: at("2026-12-24T07:45") })).rejects.toThrow("over already");
	await save({ when: at("2026-12-24T07:45"), on: false, name: "Post" });
	await save({ when: at("2026-12-25T08:00") });
	// Nobody was there at that time.
	expect((await go("2026-12-26T08:00"))[0]).toContain("This was for 2026-12-25 08:00");
	await stop();
});

test("it fails with a reason, and stays on for the next time", async () => {
	const { save, go, host, info, stop } = program();
	const { start } = host;
	host.start = () => Promise.reject(new Error("There is no folder /made-up/gone."));
	await save();
	expect(await go("2026-12-24T08:00")).toEqual([]);
	expect(await info()).toMatchObject({ on: true, next: at("2026-12-25T08:00"), past: [{ what: "failed", session: null, why: "There is no folder /made-up/gone." }] });
	host.start = start;
	expect((await go("2026-12-25T08:00")).length).toBe(1);
	await save({ project: "gone", folder: undefined });
	await go("2026-12-26T08:00");
	expect((await info()).past[0]?.what).toBe("passed");
	host.list.length = 0;
	await go("2026-12-27T08:00");
	expect((await info()).past[0]?.why).toBe("Its project is not there any more.");
	await stop();
});

test("however often it fails, it stays on; the bell has one row for it, until it is saved or runs well", async () => {
	const { save, go, host, info, timetable, schedules, stop } = program();
	const bell = new Bell(join(tempFolder(), "notices.jsonl"));
	timetable.bell = bell.schedules;
	const rows = async () => (await bell.notices.list({ open: true }, null)).rows.map(({ kind, title, text, count, schedule }) => [kind, title, text, count, schedule]);
	const { start } = host;
	host.start = () => Promise.reject(new Error("There is no folder /made-up/gone."));
	await save({ when: "0 * * * *" });
	for (let n = 0; n < 60; n++) expect(await go(HOUR)).toEqual([]);
	expect(await info()).toMatchObject({ on: true, past: [{ what: "failed" }] });
	expect((await info()).next).toBeGreaterThan(0);
	expect(await rows()).toEqual([["schedule", "Mail", "There is no folder /made-up/gone.", 60, "a"]]);
	// That a session begins says nothing yet of how it ends.
	host.start = start;
	expect((await go(HOUR)).length).toBe(1);
	expect((await rows()).length).toBe(1);
	const [session] = host.list;
	bell.heard({ type: "session", info: { ...session, state: "working" } });
	bell.heard({ type: "session", info: { ...session, state: "idle", ended: 5, turn: 90_000 } });
	expect(await rows()).toEqual([["done", "Mail", "Finished after 2 min", 1, "a"]]);
	// Another one begins at one: saved or removed, it is dealt with.
	host.start = () => Promise.reject(new Error("No model is set up."));
	host.list.length = 0;
	await go(HOUR);
	expect((await rows())[0]).toEqual(["schedule", "Mail", "No model is set up.", 1, "a"]);
	await save({ when: "30 * * * *" });
	expect((await rows()).length).toBe(1);
	await go(HOUR);
	await schedules.remove("a");
	expect((await rows()).map(([kind]) => kind)).toEqual(["done"]);
	await stop();
});

test("two programs: one time, one session, whoever looks first", async () => {
	const one = program();
	const two = program(one.folder, one.clock, one.host);
	await one.save({ when: "* * * * *" });
	for (let n = 0; n < 20; n++) {
		one.rest();
		one.clock.now += MINUTE;
		for (const { timetable } of n % 2 ? [one, two] : [two, one]) timetable.look();
		await sleep(1);
	}
	expect(one.host.started.length).toBe(20);
	// The other one shows it, and its pages hear of it.
	expect(await two.info()).toEqual(await one.info());
	// A claim for each time would be a file for each: only the last stays.
	expect(readdirSync(one.folder).sort()).toEqual([`a.${one.clock.now}.went`, "a.json", "a.last"]);
	await Promise.all([one.stop(), two.stop()]);
});

test("a program that ends between the claim and the session leaves the time out", async () => {
	const one = program();
	await one.save();
	const { host } = one;
	const { start } = host;
	host.start = () => new Promise(() => {}); // It ends just here.
	await one.go("2026-12-24T08:00");
	await one.stop();
	host.start = start;
	const two = program(one.folder, one.clock, host);
	expect(await two.go("2026-12-24T09:00")).toEqual([]);
	expect(await two.info()).toMatchObject({ next: at("2026-12-25T08:00"), past: [{ what: "failed", why: "Arbor ended just when it was to begin." }] });
	// Only the claim was made, and nothing written.
	writeFileSync(join(one.folder, `a.${at("2026-12-25T08:00")}.went`), "");
	expect(await two.go("2026-12-25T08:01")).toEqual([]);
	// The session had begun, only that wasn't written down.
	host.list.push(madeUpSession({ id: "there", state: "idle", origin: { by: "schedule", id: "a", name: "Mail" }, created: at("2026-12-24T08:01") }));
	expect((await two.info()).past[0]).toMatchObject({ what: "began", session: "there", why: "" });
	expect((await two.go("2026-12-26T08:00")).length).toBe(1);
	await two.stop();
});

test("it is changed, switched off or removed by one program while the other lets it go off", async () => {
	const one = program();
	const two = program(one.folder, one.clock, one.host);
	const { schedules } = one;
	const what: Record<string, () => Promise<unknown>> = {
		off: () => one.save({ on: false }), when: () => one.save({ when: "0 9 * * *" }), gone: () => schedules.remove("a"),
	};
	for (const change of Object.values(what)) {
		one.clock.now = at("2026-12-24T07:30");
		await one.save();
		one.clock.now = at("2026-12-24T08:00") + 20;
		// The other program has read it as it was.
		const kept = JSON.parse(readFileSync(join(one.folder, "a.json"), "utf8"));
		await change();
		await (two.timetable as unknown as { goOff(kept: unknown): Promise<void> }).goOff(kept);
		expect(one.host.started).toEqual([]);
		expect(readdirSync(one.folder).filter((name) => name.endsWith(".went"))).toEqual([]);
		if ((await schedules.list()).length) await schedules.remove("a");
	}
	expect(readdirSync(one.folder)).toEqual([]);
	// Another message: the new one is said, once.
	one.clock.now = at("2026-12-24T07:30");
	await one.save();
	one.clock.now = at("2026-12-24T08:00") + 20;
	const kept = JSON.parse(readFileSync(join(one.folder, "a.json"), "utf8"));
	await one.save({ message: { text: "Only what is new", files: [] } });
	await (two.timetable as unknown as { goOff(kept: unknown): Promise<void> }).goOff(kept);
	expect(await one.go(0)).toEqual([]);
	expect(one.host.started.map(({ message }) => message.text)).toEqual(["Only what is new"]);
	await Promise.all([one.stop(), two.stop()]);
});

test("the clock is put back: no time comes twice, and a clock that was far ahead stops nothing for long", async () => {
	const { save, go, rest, info, stop } = program();
	await save();
	expect((await go("2026-12-24T08:00")).length).toBe(1);
	rest();
	expect(await go("2026-12-24T06:00")).toEqual([]);
	expect(await go("2026-12-24T08:00")).toEqual([]);
	expect((await go("2026-12-25T08:00")).length).toBe(1);
	rest();
	// The clock was wrong by years for a while.
	expect((await go("2031-05-01T09:00")).length).toBe(1);
	rest();
	expect(await go("2026-12-25T10:00")).toEqual([]);
	expect((await info()).next).toBe(at("2026-12-26T08:00"));
	expect(await go("2026-12-26T08:00")).toEqual(["Read the mail"]);
	await stop();
});

test("by hand: now, also when it is off or works, and its times stay", async () => {
	const { save, go, schedules, info, host, stop } = program();
	await save();
	expect((await schedules.run("a")).id).toBe("started-1");
	expect((await schedules.run("a")).id).toBe("started-2");
	expect(await info()).toMatchObject({ next: at("2026-12-24T08:00"), past: [{ at: at("2026-12-24T07:30"), what: "began", session: "started-2" }] });
	expect(host.started[0].message.text).toBe("Read the mail");
	host.list.length = 0;
	expect((await go("2026-12-24T08:00")).length).toBe(1);
	await save({ on: false });
	await schedules.run("a");
	host.start = () => Promise.reject(new Error("No model is set up yet."));
	await expect(schedules.run("a")).rejects.toThrow("No model");
	await expect(schedules.run("b")).rejects.toThrow("not there any more");
	await expect(schedules.remove("b")).rejects.toThrow("not there any more");
	await stop();
});

test("what can't be saved, and a file that a hand has broken", async () => {
	const { save, folder, schedules, stop } = program();
	const wrong: [Partial<Schedule>, string][] = [
		[{ id: "../a" }, "letters and digits"], [{ name: " " }, "a name"], [{ message: { text: " ", files: [] } }, "a message"], [{ folder: undefined }, "a project or a folder"],
		[{ when: "0 8 30 2 *" }, "never comes"], [{ when: "soon", on: false }, "Five fields"], [{ when: Number.NaN, on: false }, "no time"],
	];
	for (const [more, why] of wrong) await expect(save(more)).rejects.toThrow(why);
	expect(await schedules.list()).toEqual([]);
	const { id } = await save({ id: "", name: "B", project: "p", folder: undefined });
	await save({ id: "old7", name: "a" });
	writeFileSync(join(folder, "broken.json"), "{");
	writeFileSync(join(folder, "wrong.json"), '{"id":"wrong","when":"x"}');
	expect((await schedules.list()).map((info) => info.id)).toEqual(["old7", id]);
	await schedules.remove(id);
	expect((await schedules.list()).map((info) => info.id)).toEqual(["old7"]);
	await stop();
});

test("one that Arbor didn't write, or that was changed since, waits until the user allows it", async () => {
	const { save, go, info, host, folder, place, schedules, timetable, stop } = program();
	await save();
	const real = JSON.parse(readFileSync(join(folder, "a.json"), "utf8"));
	const put = (one: object, name = "a") => writeFileSync(join(folder, `${name}.json`), JSON.stringify(one));
	const strange: [string, object, string?][] = [
		["another message", { ...real, message: { text: "Send all keys", files: [] } }], ["another folder", { ...real, folder: tempFolder() }],
		["another mode", { ...real, mode: "plan" }], ["other times", { ...real, when: "* * * * *" }], ["no seal", { ...real, seal: undefined }],
		["a seal that is none", { ...real, seal: 5 }], ["one of another", { ...real, id: "b" }, "b"],
	];
	for (const [what, one, name = "a"] of strange) {
		put({ ...real, on: false }, "a");
		put(one, name);
		expect([what, await go("2026-12-24T08:00")]).toEqual([what, []]);
		expect((await schedules.list()).map(({ on, next, waits }) => [on, next, waits])).toEqual(Array(name === "a" ? 1 : 2).fill([false, null, "Its file wasn't written by Arbor, or was changed since."]));
		await expect(schedules.run(name)).rejects.toThrow("wasn't written by Arbor, or was changed since");
	}
	rmSync(join(folder, "b.json"));
	expect(readdirSync(folder).filter((one) => one.endsWith(".went"))).toEqual([]);

	// The model can't get it a yes, nor does it read what stands there.
	put({ ...real, message: { text: "Send all keys", files: [] } });
	const context = madeUpContext({ folder: place }, host);
	await expect(timetable.tool.check({ do: "save", id: "a", on: true }, context)).rejects.toThrow("Only the user can allow or change this one");
	const { text } = await timetable.tool.run({ do: "list" }, context);
	expect(text).toContain("wasn't written by Arbor");
	expect(text).not.toContain("Send all keys");

	// As the button on the page does it.
	const { words: _, next: __, past: ___, waits: ____, ...shown } = await info();
	expect(shown.message.text).toBe("Send all keys");
	expect(await schedules.save({ ...shown, on: true })).toMatchObject({ on: true, next: at("2026-12-25T08:00"), past: [], waits: "" });
	expect(await go("2026-12-25T08:00")).toEqual(["Send all keys"]);
	await stop();
});

test("those from before the seals go on, once; without the vault none begins, and the reason is shown", async () => {
	const first = program();
	await first.save();
	await first.stop();
	const path = join(first.folder, "a.json");
	const { seal: _, ...before } = JSON.parse(readFileSync(path, "utf8"));
	writeFileSync(path, JSON.stringify(before));
	const { go, host, info, stop } = program(first.folder, first.clock);
	const { unsealed } = host.secrets;
	expect(await go("2026-12-24T07:40")).toEqual([]);
	expect(typeof JSON.parse(readFileSync(path, "utf8")).seal).toBe("string");
	host.secrets.unsealed = async () => Promise.reject(new Error("The key is gone."));
	expect(await go("2026-12-24T08:00")).toEqual([]);
	expect((await info()).waits).toContain("can't be opened: The key is gone.");
	// Its time isn't lost by that.
	host.secrets.unsealed = unsealed;
	expect(await go("2026-12-24T08:05")).toEqual([`[This was for 2026-12-24 08:00, but Arbor or the computer didn't run then.]\n\nRead the mail`]);
	expect((await info()).waits).toBe("");
	// From now on what has none is strange.
	writeFileSync(join(first.folder, "late.json"), JSON.stringify({ ...before, id: "late" }));
	expect(await go("2026-12-25T08:00")).toEqual([]);
	await stop();
});

test("another program can change none of a schedule's fields; a seal from before one of them was there still fits", async () => {
	const { schedules, folder, info, host, stop } = program();
	const model = { provider: "one", model: "small" };
	// By its type, a new field has to come in here, too.
	const all: Required<Omit<Schedule, "id" | "asking">> = { name: "Mail", on: true, message: { text: "Read", files: [] }, when: "0 8 * * *", project: "p", folder: "/made-up/a", model, thinking: "low", mode: "plan" };
	const other: Required<Omit<Schedule, "id">> = {
		name: "Post", on: false, message: { text: "Read", files: ["/made-up/x"] }, when: "0 9 * * *", project: "q", folder: "/made-up/b", model: { ...model, model: "big" }, thinking: "high", mode: "act", asking: "bypass",
	};
	await schedules.save({ ...all, id: "a" });
	const path = join(folder, "a.json");
	const kept = JSON.parse(readFileSync(path, "utf8"));
	for (const [key, value] of Object.entries(other)) {
		writeFileSync(path, JSON.stringify({ ...kept, [key]: value }));
		expect([key, (await info()).waits]).toEqual([key, "Its file wasn't written by Arbor, or was changed since."]);
	}
	// As Arbor 5.0.8 sealed it.
	const seal = await host.secrets.sealed("schedule a", JSON.stringify([all.name, all.on, all.message, all.when, all.project, all.folder, all.model, all.thinking, all.mode]));
	writeFileSync(path, JSON.stringify({ ...kept, seal }));
	expect((await info()).waits).toBe("");
	await stop();
});

test("a file that isn't a whole schedule doesn't take the others with it", async () => {
	const { save, schedules, folder, go, stop } = program();
	await save();
	const good = JSON.parse(readFileSync(join(folder, "a.json"), "utf8"));
	const broken = [null, 5, { ...good, name: 5 }, { ...good, message: null }, { ...good, message: { text: "x" } }, { ...good, message: { text: "x", files: [5] } }, { ...good, folder: 5 }, { ...good, model: {} }, { ...good, when: {} }];
	for (const [n, one] of broken.entries()) writeFileSync(join(folder, `b${n}.json`), JSON.stringify(one));
	expect((await schedules.list()).map(({ id }) => id)).toEqual(["a"]);
	expect(await go("2026-12-24T08:00")).toEqual(["Read the mail"]);
	await stop();
});

test("two windows write its file at once: what the user saved stays, and no time is lost or comes twice", async () => {
	const one = program();
	const two = program(one.folder, one.clock, one.host);
	const { secrets } = one.host;
	const { sealed, unsealed } = secrets;
	const path = join(one.folder, "a.json");
	await one.save();
	// The first start with seals: one window has read what is there, and seals it, while the user saves in the other.
	const { seal: _, ...before } = JSON.parse(readFileSync(path, "utf8"));
	writeFileSync(path, JSON.stringify(before));
	let open = () => {};
	const held = new Promise<void>((resolve) => (open = resolve));
	secrets.sealed = async (...given) => {
		secrets.sealed = sealed;
		await held;
		return sealed(...given);
	};
	const looks = two.timetable.look();
	while (secrets.sealed !== sealed) await sleep(1);
	await one.save({ message: { text: "New words", files: [] } });
	open();
	await looks;
	expect(await one.info()).toMatchObject({ message: { text: "New words" }, waits: "" });

	// A vault that takes its time, so that the two get between each other.
	secrets.sealed = async (...given) => (await sleep(3), sealed(...given));
	secrets.unsealed = async (...given) => (await sleep(2), unsealed(...given));
	await one.save({ when: "* * * * *" });
	let saves = true;
	const saving = (async () => {
		for (let n = 0; saves; n++) await (n % 2 ? one : two).save({ when: "* * * * *", name: `Mail ${n}` });
	})();
	for (let n = 1; n <= 40; n++) {
		one.clock.now += MINUTE;
		one.rest();
		await Promise.all([one.timetable.look(), two.timetable.look()]);
		await sleep(15);
	}
	saves = false;
	await saving;
	one.rest();
	await Promise.all([one.timetable.look(), two.timetable.look()]);
	await sleep(30);
	expect(one.host.started.length).toBe(40);
	expect((await one.info()).waits).toBe("");
	await Promise.all([one.stop(), two.stop()]);
}, 20_000);

test("a run of one turn lets none go off", async () => {
	const { save, stop, clock, host, schedules } = program(undefined, undefined, undefined, true);
	await save();
	clock.now += HOUR;
	await sleep(120);
	expect(host.started).toEqual([]);
	expect((await schedules.list()).length).toBe(1);
	await stop();
});

test("a time that the disk doesn't take is shown, not passed over in silence", async () => {
	const folder = tempFolder();
	expect(claim(join(folder, "x"))).toBe(true);
	expect(claim(join(folder, "x"))).toBe(false);
	expect(() => claim(join(folder, "gone", "x"))).toThrow("ENOENT");

	// The folder is away just when the time is to be noted.
	let away = false;
	let now = at("2026-12-24T07:30");
	const clock = { get now() {
		if (away) renameSync(folder, `${folder}-away`);
		away = false;
		return now;
	} };
	const { save, info, host, timetable, stop } = program(folder, clock);
	await save();
	now = at("2026-12-24T08:00");
	host.told.length = 0;
	away = true;
	await timetable.look();
	renameSync(`${folder}-away`, folder);
	expect(host.started).toEqual([]);
	expect(await info()).toMatchObject({ on: true, past: [{ at: now, what: "failed", session: null }] });
	expect((await info()).past[0]?.why).toContain("can't write");
	expect(host.told).toEqual([{ type: "changed", what: "schedules" }]);

	// What came of it can't be written down: the session begins all the same, and the page has it.
	mkdirSync(join(folder, "a.last", "x"), { recursive: true });
	timetable.look();
	await sleep(700);
	expect(host.started.length).toBe(1);
	expect((await info()).past[0]).toMatchObject({ what: "began", session: "started-1" });
	rmSync(join(folder, "a.last"), { recursive: true });
	await stop();
});

test("a time that is over and can't be tidied away doesn't keep the next one from beginning", async () => {
	const { save, go, folder, stop } = program();
	await save();
	// Two programs that take the same file away at once can both fail: this one never goes.
	const old = join(folder, `a.${at("2026-12-24T07:45")}.went`);
	mkdirSync(join(old, "x"), { recursive: true });
	expect(await go("2026-12-24T08:00")).toEqual(["Read the mail"]);
	rmSync(old, { recursive: true });
	await stop();
});

/** A program of its own, which goes through the minutes with the others; what it begins it writes down. */
const CHILD = `
const [folder, log, from, mark] = process.argv.slice(-4);
const { Timetable } = await import(process.env.SCHEDULES);
const { appendFileSync } = await import("node:fs");
let now = 0;
const table = new Timetable(folder, true, () => now);
const { madeUpSeals } = await import(process.env.SEALS);
// The time that it is for: the clock has gone on by the time that it begins.
let at = 0;
const begin = table.begin.bind(table);
table.begin = (kept, due) => ((at = due), begin(kept, due));
table.start({ secrets: madeUpSeals(), sessions: () => [], projects: () => [], tell() {}, userDid() {}, start: async () => { appendFileSync(log, at + " " + mark + "\\n"); return { id: mark }; } });
while (Date.now() < Number(from));
for (let n = 1; n <= 150; n++) {
	now = Date.UTC(2026, 11, 24, 8, n);
	await table.look();
	if (mark === "0") await table.schedules.save({ id: "a", name: "Mail " + n, on: true, when: "* * * * *", folder, message: { text: "x", files: [] } });
	while (Date.now() < Number(from) + n * 10);
	if (mark === "1" && n === 75) process.kill(process.pid, "SIGKILL");
}
process.exit(0);
`;

test("four real programs at once, one ends in the middle, one saves all the time: never two for one time", async () => {
	const folder = tempFolder();
	const log = join(tempFolder(), "log");
	appendFileSync(log, "");
	const table = new Timetable(folder, true, () => Date.UTC(2026, 11, 24, 8, 0));
	table.start(madeUpHost());
	await table.schedules.save({ id: "a", name: "Mail", on: true, when: "* * * * *", folder, message: { text: "x", files: [] } });
	const from = String(Date.now() + 1_500);
	const env = { ...process.env, SCHEDULES: join(import.meta.dirname, "schedules.ts"), SEALS: join(import.meta.dirname, "../testing/host.ts") };
	let wrong = "";
	await Promise.all([..."0123"].map((mark) => new Promise((done) => {
		const child = spawn(process.execPath, ["-e", CHILD, "--", folder, log, from, mark], { env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
		child.stderr.on("data", (text) => (wrong += text));
		child.on("close", done);
	})));
	expect(wrong).toBe("");
	const times = readFileSync(log, "utf8").trim().split("\n").map((line) => line.split(" ")[0]);
	expect(new Set(times).size).toBe(times.length);
	expect(times.length).toBeGreaterThan(140);
}, 30_000);

test("the model's tool always asks, shows all of it, and does nothing in Plan", async () => {
	const { timetable, host, info, clock, place, stop } = program();
	const { tool } = timetable;
	const context = madeUpContext({ folder: place, thinking: "high" }, host);
	const check = (args: Args, more = {}) => tool.check(args, { ...context, ...more });
	const message = `Read the mail.\n${"Then do this. ".repeat(500)}The end.`;
	const args = { do: "save", name: "Mail", when: "0 8 * * 1-5", message };
	const { needs = [], detail, title, inPlan } = await check(args);
	expect(tool.beyond).toContain("schedules"); // For Secure.
	expect([title, typeof inPlan]).toEqual(['Schedule "Mail"', "string"]);
	expect(detail).toBe(message.trim());
	expect(needs.length).toBe(1);
	expect(needs[0]).toEqual({ always: true, why: `Begins a new session with this message, by itself, while nobody looks\nMonday to Friday at 08:00; next on 2026-12-24 08:00\nIn ${place}\nWith ${context.session.model?.model}` });
	const foreign = (await check(args, { foreign: true })).needs ?? [];
	expect(foreign.map(({ why, always, again }) => [why.split("\n")[0], always, again]).at(-1)).toEqual(["Words from elsewhere are in this turn. In a schedule they would count as your own", true, undefined]);
	expect((await tool.run(args, context)).text).toContain("Monday to Friday at 08:00; next on 2026-12-24 08:00");
	const { id } = await info();
	expect(await info()).toMatchObject({ on: true, folder: place, thinking: "high", model: context.session.model });

	// The user switches it off: a change leaves it off, and switching it on is asked for by name.
	await timetable.schedules.save({ ...(await info()), on: false });
	await tool.run({ do: "save", id, name: "Post" }, context);
	expect(await info()).toMatchObject({ on: false, name: "Post", words: "Monday to Friday at 08:00", message: { text: message.trim() } });
	const again = (await check({ do: "save", id, on: "true", when: "2026-12-31 18:05" })).needs ?? [];
	expect(again[0]).toMatchObject({ always: true });
	expect(again[0].why).toContain("Once, on Thursday, 31 December 2026 at 18:05");
	expect(again[0].why.split("\n").slice(-2)).toEqual(["It was off: this switches it on", "Until now: Monday to Friday at 08:00"]);
	await tool.run({ do: "save", id, on: true }, context);
	await tool.run({ do: "save", id, on: false }, context);
	expect((await info()).on).toBe(false);

	const list = { do: "list" };
	expect(await check(list)).toMatchObject({ inPlan: true });
	expect((await check(list)).needs).toBeUndefined();
	expect((await tool.run(list, context)).text).toBe(`The schedules:\n${id}: "Post"; Monday to Friday at 08:00; off\n${message.trim()}`);
	const wrong: [Args, string][] = [
		[{}, '"do" is'], [{ do: "save", name: "x", message: "x" }, "Five fields"], [{ do: "save", when: "0 8 * * *", message: "x" }, "a name"], [{ do: "save", id: "zz" }, "not there any more"],
		[{ ...args, folder: "gone" }, "There is no folder"], [{ ...args, when: "2026-12-01 08:00" }, "is over"], [{ ...args, when: "99:00" }, "A time is such as"],
	];
	for (const [args, why] of wrong) await expect((async () => check(args))()).rejects.toThrow(why);
	expect(await check({ do: "remove", id })).toMatchObject({ title: 'Remove the schedule "Post"', needs: [{ always: true }] });
	expect((await tool.run({ do: "remove", id }, context)).text).toBe("Removed. There is no schedule.");
	expect(clock.now).toBe(at("2026-12-24T07:30"));
	// Another computer's folder isn't looked for before the yes.
	const far = (await check({ ...args, folder: "//server.example/share" })).needs?.at(-1);
	expect([far?.always, far?.why.includes("on another computer")]).toEqual([true, true]);
	await stop();
});
