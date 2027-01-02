import { describe, expect, test } from "bun:test";
import { round } from "../parts/bars";
import { familiesOf, type FileEntry, type HistoryRow, type Project, type Provider, type ScheduleInfo, type SessionInfo } from "../../api";
import { nameFor, titlesOf } from "../models";
import { ahead, since, soon } from "../say";
import { cardsFor, withWords } from "./cards";
import { below, entryRows, folderRows, isIn, isSame, parentOf, placeIn, sorted, wayTo } from "./folders";
import { daysOf, groupsOf, joined } from "./history";
import { dayBack } from "./notices";
import { marked } from "./memory";
import { timesOf, whenOf } from "./schedules";
import { foundRows, iconOf, rowsOf, sameRows } from "./rows";
import { dayOf, daysUntil, sum } from "./stats";
import { dueOf } from "./top";

const one = { requests: 2, prompt: 100, cached: 80, written: 5, time: 1000 };

test("sums: a cost only where one is known", () => {
	expect(sum([{ ...one, cost: null }, { ...one, cost: 0.5 }])).toEqual({ requests: 4, prompt: 200, cached: 160, written: 10, time: 2000, cost: 0.5 });
	expect(sum([{ ...one, cost: null }]).cost).toBeNull();
	expect(sum([]).requests).toBe(0);
});

test("cards: only what works here, in their order, at most eight", () => {
	const names = (given: Partial<Parameters<typeof cardsFor>[0]>) => cardsFor({ tasks: ["first-lesson", "check-my-pc"], makes: [], search: true, worked: false, ...given }).map(({ id }) => id);
	expect(names({})).toEqual(["learn", "app", "files", "look-up", "ask-file", "write", "bug", "pc"]);
	expect(names({ worked: true, search: false, tasks: ["first-lesson"] })).toEqual(["app", "files", "ask-file", "write", "bug"]);
	expect(names({ worked: true, makes: ["picture"] })).toEqual(["app", "files", "look-up", "ask-file", "write", "picture", "bug", "pc"]);
	expect(names({ makes: ["picture", "change", "video"] })).toEqual(["learn", "app", "files", "look-up", "ask-file", "write", "picture", "clip"]);
	expect(names({ makes: ["speech", "transcript", "change"] })).not.toContain("picture");
});

test("a card's words stand before what was typed, and take the place of another card's", () => {
	expect(withWords("Help me write ", "")).toBe("Help me write ");
	expect(withWords("Help me write ", "a cat")).toBe("Help me write a cat");
	expect(withWords("Make a picture of ", "Help me write a cat")).toBe("Make a picture of a cat");
	expect(withWords("Make a picture of ", "Make a picture of a cat")).toBe("Make a picture of a cat");
});

test("a provider that is added gets a name of its own, and those of one name are told apart", () => {
	const at = (id: string, name: string, values: Record<string, string>): Provider => ({ id, name, known: "custom", values, secrets: [] });
	const one = at("a", "Server", { url: "http://10.0.0.1:80/v1" });
	const names = (values: Record<string, string>, ...others: Provider[]) => nameFor("Server", values, others);
	expect(names({ url: "localhost:8080" })).toBe("Server");
	expect(names({ url: "localhost:8080" }, one)).toBe("Server, localhost:8080");
	expect(names({ url: "https://models.example.org/v1" }, one)).toBe("Server, models.example.org");
	expect(names({ region: "north" }, one)).toBe("Server, north");
	expect(names({}, one)).toBe("Server 2");
	expect(names({ url: "h:1" }, one, at("b", "Server, h:1", {}), at("c", "Server 2", {}))).toBe("Server 3");
	expect(names({ url: "http://[" }, one)).toBe("Server, http://[");

	const titles = (...all: Provider[]) => [...titlesOf(all).values()];
	expect(titles(one, at("b", "Shed", {}))).toEqual(["Server", "Shed"]);
	expect(titles(one, at("b", "Server", { url: "localhost:8080/v1" }), at("c", "Server", {}))).toEqual(["Server, 10.0.0.1", "Server, localhost:8080", "Server, c"]);
	expect(titles(one, { ...one, id: "b" })).toEqual(["Server, a", "Server, b"]);
});

test("the last days are each there once, over the end of a year and where a clock is changed", () => {
	expect(daysUntil(new Date(2027, 0, 2, 23, 59), 4).map(dayOf)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
	expect(new Set(daysUntil(new Date(2026, 10, 20), 300).map(dayOf)).size).toBe(300);
});

test("an axis ends at a round number", () => {
	expect([0, 1, 3, 10, 11, 49_000, 51_000, 7e6].map(round)).toEqual([1, 1, 5, 10, 20, 50_000, 100_000, 1e7]);
});

test("words that were found stand out, whatever they are made of", () => {
	const parts = (text: string, words: string) => [marked(text, words)].flat().map((part) => (typeof part === "string" ? part : `[${(part as unknown as { props: { children: string } }).props.children}]`)).join("");
	expect(parts("Why does Rücken take 4 s?", "rücken 4")).toBe("Why does [Rücken] take [4] s?");
	expect(parts("a.b (c)", ". (")).toBe("a.b (c)");
	expect(parts("a.b (c)", "")).toBe("a.b (c)");
});

const NOW = new Date(2026, 11, 24, 12).getTime();
const some = (id: string, state: SessionInfo["state"] = "idle", ago = 0, more: Partial<SessionInfo> = {}) =>
	({ id, title: id, state, updated: NOW - ago * 60_000, project: null, parent: null, folder: "/work/shop", jobs: [], model: null, usage: null, asking: "auto", now: null, ...more }) as unknown as SessionInfo;
const SHOP: Project = { id: "shop", name: "Shop", folder: "/shop" };
const inShop = { project: "shop" };
/** Each row as "level name", with + or - when it folds. */
const drawn = (...given: Parameters<typeof rowsOf>) => rowsOf(...given).map(({ level, name, open }) => `${level}${open === undefined ? "" : open ? "+" : "-"} ${name}`);

describe("the rows of the side bar", () => {
	test("what waits for the user is first, then what works, then what was used last; a parent counts as its most urgent", () => {
		const list = [some("old", "waitsForYou", 9), some("done", "idle", 1), some("now", "working"), some("new", "waitsForYou", 3), some("parent", "idle", 99), some("sub", "waitsForYou", 1, { parent: "parent" })];
		expect(familiesOf(list).map(({ info }) => info.id)).toEqual(["parent", "new", "old", "now", "done"]);
	});
	test("projects by their names, then what is in none; six at rest are there, and what waits or works besides", () => {
		const rest = Array.from({ length: 9 }, (_, index) => some(`r${index}`, "idle", index + 10, inShop));
		const list = [...rest, some("busy", "working", 0, inShop), some("asks", "waitsForYou", 50, inShop), some("loose"), some("gone", "idle", 5, { project: "gone" })];
		const other: Project = { id: "a", name: "Attic", folder: "/a" };
		const first = ["1 Attic", "1+ Shop", "2 asks", "2 busy", "2 r0", "2 r1", "2 r2", "2 r3", "2 r4", "2 r5"];
		expect(drawn(list, [SHOP, other])).toEqual([...first, "2 3 older", "1+ No project", "2 loose", "2 gone"]);
		// The one in front is there in any case.
		expect(drawn(list, [SHOP, other], { on: "r8" })).toEqual([...first, "2 r8", "2 2 older", "1+ No project", "2 loose", "2 gone"]);
		expect(drawn(list, [SHOP, other], { hand: { "o:p:shop": true } }).slice(9, 14)).toEqual(["2 r5", "2 r6", "2 r7", "2 r8", "2 Show fewer"]);
	});
	test("a folded project says what waits and works in it, and shows the one in front alone", () => {
		const list = [some("one", "waitsForYou", 1, inShop), some("two", "idle", 2, inShop), some("sub", "working", 3, { ...inShop, parent: "two" })];
		const hand = { "p:shop": false };
		expect(rowsOf(list, [SHOP], { hand })).toMatchObject([{ waits: 1, works: 1, open: false, words: "Shop, project, 1 waiting for you, 1 working" }]);
		expect(drawn(list, [SHOP], { hand, on: "sub" })).toEqual(["1- Shop", "2 sub"]);
	});
	test("sub sessions and jobs are open while one of them has something to say or is in front; the hand counts more", () => {
		const jobs = [{ id: "j", kind: "command" as const, title: "npm run dev", since: NOW - 120_000, until: null, log: null }];
		expect(drawn([some("a"), some("b", "idle", 1, { parent: "a" })], [])).toEqual(["1+ Sessions", "2- a"]);
		expect(drawn([some("a"), some("b", "idle", 1, { parent: "a" })], [], { on: "b" })).toEqual(["1+ Sessions", "2+ a", "3 b"]);
		expect(drawn([some("a"), some("b", "failed", 1, { parent: "a" })], [], { hand: { "s:a": false } })).toEqual(["1+ Sessions", "2- a"]);
		expect(rowsOf([some("a", "waitsForOthers", 0, { jobs })], [], { now: NOW }).at(-1)).toMatchObject({ level: 3, name: "npm run dev", words: "npm run dev, runs, 2 min", at: 1, of: 1 });
	});
	test("parents that lead back to each other lose no session", () => {
		expect(drawn([some("a", "idle", 0, { parent: "b" }), some("b", "idle", 1, { parent: "a" }), some("c", "idle", 2, { parent: "c" })], [])).toEqual(["1+ Sessions", "2 a", "2 b", "2 c"]);
	});
	test("a row says in words what its marks say", () => {
		const now = { asks: "approval", title: "npm test", since: NOW } as SessionInfo["now"];
		expect(rowsOf([some("a", "waitsForYou", 4, { now, asking: "bypass" })], [], { now: NOW })[1].words).toBe("a, waits for you, Allow, bypass, 4 min");
		// Its Bypass from before a start isn't read yet.
		expect(rowsOf([some("a", "idle", 4, { asking: "auto", keptBypass: "reading" })], [], { now: NOW })[1]).toMatchObject({ words: "a, bypass, 4 min", bypass: true, tip: `a\n/work/shop\nBypass: not read from the vault yet\nLast used ${new Date(NOW - 240_000).toLocaleString()}` });
	});
	test("a provider's icon is there only when there are several", () => {
		const icons = new Map([["x", "claude"], ["y", "local"]]);
		const of = (...providers: string[]) => rowsOf(providers.map((provider) => some(provider, "idle", 0, { model: { provider, model: "m" } })), [], { icons }).slice(1).map((row) => (row.type === "session" ? row.icon : ""));
		expect([of("x"), of("x", "y")]).toEqual([[""], ["claude", "local"]]);
		const icon = (known: string, url: string) => iconOf({ id: "", name: "", known, values: { url }, secrets: [] }, []);
		expect(["http://127.0.0.1:1", "http://box:1", "http://[::1]:1", "http://172.20.0.3", "http://172.40.0.3", "https://models.example.org", ""].map((url) => icon("custom", url))).toEqual(["local", "local", "local", "local", "cloud", "cloud", "cloud"]);
		expect([icon("anthropic", ""), icon("openrouter", ""), icon("azure-openai", "")]).toEqual(["claude", "openrouter", "openai"]);
	});
	test("a row says how many sub sessions work inside, and those that wait when they aren't in sight; the hint has what there is no room for", () => {
		const list = [some("a", "idle", 0, { model: { provider: "x", model: "oak-7b" }, asking: "bypass" } as never), some("b", "working", 0, { parent: "a" }), some("c", "waitsForYou", 0, { parent: "b" })];
		const titles = new Map([["x", "Workshop"]]);
		const of = (hand: Record<string, boolean>) => rowsOf(list, [], { hand, titles, now: NOW })[1];
		expect(of({})).toMatchObject({ waits: 0, works: 1, bypass: true, tip: `a\n/work/shop\noak-7b, Workshop\nBypass: it asks for nothing\nLast used ${new Date(NOW).toLocaleString()}`, words: "a, bypass, 1 inside working, now" });
		expect(of({ "s:a": false })).toMatchObject({ waits: 1, works: 1, words: "a, bypass, 1 inside waiting for you, 1 inside working, now" });
	});
	test("a row that says the same stays the same, so it isn't drawn again", () => {
		const before = new Map();
		const first = sameRows(rowsOf([some("a"), some("b")], [], { now: NOW }), before);
		const next = sameRows(rowsOf([some("a", "idle", 0, { usage: { prompt: 5 } as never }), some("b", "failed")], [], { now: NOW }), before);
		const kept = (id: string) => first.find((row) => row.id === id) === next.find((row) => row.id === id);
		expect([kept("s:a"), kept("s:b")]).toEqual([true, false]);
	});
	test("a timer that Arbor didn't write says that it waits, not when it goes off", () => {
		const jobs = [{ id: "j", kind: "timer" as const, title: "Waits for your yes: Go\u202Eno", since: NOW, until: NOW + 120_000, log: null, waits: { why: "", whole: "" } }];
		expect(rowsOf([some("a", "idle", 0, { jobs })], [], { now: NOW }).at(-1)).toMatchObject({ level: 3, waits: true, words: "Waits for your yes: Go\\u{202e}no, waits for you" });
	});
	test("what was found stands without its projects, its jobs and its sub sessions", () => {
		expect(foundRows([some("a", "working", 0, { ...inShop, parent: "x" }), some("b")]).map(({ level, name, at, of }) => [level, name, at, of])).toEqual([[1, "a", 1, 2], [1, "b", 2, 2]]);
	});
});

test("under Schedules stand four at most: what runs, then what comes next", () => {
	const list = [["a", 5], ["b", 3], ["off", null], ["c", 9], ["d", 7], ["runs", 99], ["e", 8]].map(([id, next]) => ({ id, name: id, next }) as unknown as ScheduleInfo);
	const of = (id: string, state: SessionInfo["state"]) => some(`of ${id}`, state, 0, { origin: { by: "schedule", id, name: "" } });
	expect(dueOf(list, [of("runs", "waitsForYou"), of("e", "idle")]).map(({ id, session }) => [id, session?.id])).toEqual([["runs", "of runs"], ["b", undefined], ["a", undefined], ["d", undefined]]);
});

test("what comes next has few letters", () => {
	const at = (...[day, hour, minute]: number[]) => soon(new Date(2026, 11, day, hour, minute).getTime(), NOW);
	expect([at(24, 11, 0), at(24, 12, 38), at(24, 15, 0), at(25, 8, 5), at(26, 13, 0), at(31, 9, 0)]).toEqual(["in 1 min", "in 38 min", "15:00", "08:05", "Sat", "31 Dec"]);
});

test("ago is said only of minutes and hours", () => {
	const now = Date.now();
	expect(since(now)).toBe("now");
	expect(since(now - 5 * 60_000)).toBe("5 min ago");
	expect(since(now - 3 * 24 * 3_600_000)).not.toContain("ago");
});

test("a time to come has its day in words as long as the day is near", () => {
	const now = new Date(2026, 11, 24, 23, 30).getTime();
	const on = (day: number, hour = 8, month = 11) => ahead(new Date(2026, month, day, hour).getTime(), now);
	expect([on(24, 23), on(25, 0), on(26), on(30), on(31), on(2, 8, 12)]).toEqual([
		"today at 23:00", "tomorrow at 00:00", "Saturday at 08:00", "Wednesday at 08:00", "31 Dec at 08:00", "2 Jan 2027 at 08:00",
	]);
});

test("a schedule's times come back out of the form as they went in", () => {
	for (const when of ["0 8 * * 1-5", "5 0 * * *", "*/15 * * * *", "0 * * * *", "0 */6 * * *", "30 22 * * 0", "0 9 * * 0,6", "0 9 1 */3 *", "0 8 * * mon-fri", "0 8-18 * * *", "61 8 * * *", new Date(2027, 1, 22, 8, 15).getTime()]) {
		expect(whenOf(timesOf(when))).toBe(when);
	}
	expect(["0 8 * * 1-5", "5 0 * * *", "*/15 * * * *", "0 8 * * mon-fri", "0 8 1 * *", 1e12].map((when) => timesOf(when).how)).toEqual(["week", "day", "often", "fields", "fields", "once"]);
	// The same days, written otherwise.
	expect(whenOf(timesOf(" 0  8 * * 5-7 "))).toBe("0 8 * * 0,5,6");
	expect(whenOf(timesOf("0 8 * * 1,2,3"))).toBe("0 8 * * 1-3");
	expect(timesOf("0 8 * * 5-1").how).toBe("fields");
});

test("a time that isn't whole yet is none", () => {
	const times = timesOf("0 8 * * 1-5");
	expect(whenOf({ ...times, time: "" })).toBeNull();
	expect(whenOf({ ...times, days: [] })).toBeNull();
	expect(whenOf({ ...times, how: "once", once: "" })).toBeNull();
	expect(whenOf({ ...times, how: "fields", fields: " " })).toBeNull();
});

const file = (path: string, more: Partial<FileEntry> = {}): FileEntry => ({ path, name: path.split(/[\\/]/).at(-1) ?? "", folder: false, link: false, hidden: false, size: 1000, changed: 0, ...more });

test("a path leads up to its drive, its share or the root, and Windows' capitals and slashes are one", () => {
	const up = (path: string) => wayTo(path).map(({ path, name }) => `${name}=${path}`);
	expect(up("C:\\work\\shop")).toEqual(["C:=C:\\", "work=C:\\work", "shop=C:\\work\\shop"]);
	expect(up("/home/mira")).toEqual(["/=/", "home=/home", "mira=/home/mira"]);
	expect(up("\\\\shed\\seeds\\old")).toEqual(["\\\\shed\\seeds=\\\\shed\\seeds", "old=\\\\shed\\seeds\\old"]);
	expect(["C:\\", "C:/", "/", "\\\\shed\\seeds"].map(parentOf)).toEqual([null, null, null, null]);
	expect([isSame("C:\\Work\\", "c:/work"), isSame("/Work", "/work"), isIn("C:\\work\\a", "c:/work"), isIn("C:\\workshop", "C:\\work"), isIn("/a", "/"), isIn("C:\\a", "C:\\")]).toEqual([true, false, true, false, true, true]);
	expect([below("C:\\work\\src\\a", "C:\\work"), below("C:\\a", "C:\\"), below("/a", "/"), below("/a", "/a")]).toEqual(["src\\a", "a", "a", ""]);
});

test("a folder's order: folders first whichever way, numbers as numbers, then the newest and the biggest first", () => {
	const all = [file("/part 10.ts", { size: 5, changed: 3 }), file("/Part 2.ts", { size: 9, changed: 1 }), file("/a.md", { size: 7, changed: 2 }), file("/z", { folder: true }), file("/b", { folder: true, changed: 9 })];
	const by = (by: "name" | "changed" | "kind" | "size", down = false) => sorted(all, { by, down }).map(({ name }) => name).join();
	expect(by("name")).toBe("b,z,a.md,Part 2.ts,part 10.ts");
	expect(by("name", true)).toBe("z,b,part 10.ts,Part 2.ts,a.md");
	expect(by("changed")).toBe("b,z,part 10.ts,a.md,Part 2.ts");
	expect(by("size", true)).toBe("b,z,part 10.ts,a.md,Part 2.ts");
	expect(by("kind")).toBe("b,z,a.md,Part 2.ts,part 10.ts");
});

test("a file's row says all of it in words, a mark is by the name in the folder shown, and what was found says where", () => {
	const [plain, odd] = entryRows([file("/w/a.ts"), file("/w/constructor")], { "a.ts": "U" }, null, ["/w/a.ts"]);
	expect(plain.words).toMatch(/^a\.ts, TypeScript, New, and git doesn't know it, 1 Jan 1970 \d\d:\d\d, 1 KB$/);
	expect([plain.mark, plain.dim, odd.mark, odd.dim]).toEqual(["U", true, undefined, false]);
	const [found] = entryRows([file("/w/src/deep/a.ts")], { "a.ts": "U" }, "/w");
	expect([found.mark, found.place, found.words.includes("in src/deep")]).toEqual([undefined, "src/deep", true]);
});

test("the tree of folders shows one below the nearest root, with all over it open", () => {
	const roots = [{ path: "C:\\", name: "Disk", drive: true }, { path: "C:\\work", name: "Work", drive: false }];
	const place = placeIn(roots, "c:\\work\\a\\b");
	expect(place).toEqual({ id: "C:\\work\nc:\\work\\a\\b", ways: [{ id: "C:\\work\nC:\\work", path: "C:\\work" }, { id: "C:\\work\nc:\\work\\a", path: "c:\\work\\a" }] });
	expect(placeIn(roots, "D:\\x")).toBeNull();
	const inside = new Map([["C:\\work", [file("C:\\work\\a", { folder: true }), file("C:\\work\\e", { folder: true })]], ["C:\\work\\e", []]]);
	const rows = folderRows(roots, inside, new Set(["C:\\work\nC:\\work", "C:\\\nC:\\"]));
	expect(rows.map(({ name, level, at, of, open }) => [name, level, at, of, open])).toEqual([["Disk", 1, 1, 2, false], ["Work", 1, 2, 2, true], ["a", 2, 1, 2, false], ["e", 2, 2, 2, undefined]]);
});

test("the last days begin at midnight, over the end of a year, too", () => {
	const now = new Date(2027, 0, 2, 15).getTime();
	expect([1, 7, 30].map((days) => dayBack(days, now))).toEqual([new Date(2027, 0, 2), new Date(2026, 11, 27), new Date(2026, 11, 4)].map((day) => day.getTime()));
	expect(daysOf([{ at: dayBack(1, now) }, { at: dayBack(1, now) - 1 }, { at: dayBack(2, now) }], now).map(({ day, rows }) => [day, rows.length])).toEqual([["Today", 1], ["Yesterday", 2]]);
});

test("the history by days and sessions, and what is new stands before what was fetched already", () => {
	const row = (id: string, at: number, session: string | null = "a") => ({ id, at, session }) as HistoryRow;
	const now = new Date(2027, 0, 2, 0, 30).getTime();
	const at = (month: number, day: number, year = 2027) => new Date(year, month, day, 0, 10).getTime();
	const days = groupsOf([row("1", at(0, 2)), row("2", at(0, 2)), row("3", at(0, 2), "b"), row("4", at(0, 2)), row("5", at(0, 1), null), row("6", at(11, 30, 2026))], now);
	expect(days.map(({ day, parts }) => [day, parts.map((part) => part.map(({ id }) => id).join())])).toEqual([["Today", ["1,2", "3", "4"]], ["Yesterday", ["5"]], ["Wednesday, 30 December 2026", ["6"]]]);
	const ids = (before: string, fresh: string) => joined([...before].map((id) => row(id, 0)), [...fresh].map((id) => row(id, 0))).map(({ id }) => id).join("");
	expect([ids("cba", "edcb"), ids("cba", "cb"), ids("cba", "zyx"), ids("", "ab"), ids("ab", "")]).toEqual(["edcba", "cba", "zyx", "ab", ""]);
});
