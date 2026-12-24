import { expect, test } from "bun:test";
import { round } from "../parts/bars";
import type { Provider, SessionInfo } from "../../api";
import { nameFor, titlesOf } from "../models";
import { ahead, since } from "../say";
import { marked } from "./memory";
import { timesOf, whenOf } from "./schedules";
import { inOrder } from "./sessions";
import { dayOf, daysUntil, sum } from "./stats";

const one = { requests: 2, prompt: 100, cached: 80, written: 5, time: 1000 };

test("sums: a cost only where one is known", () => {
	expect(sum([{ ...one, cost: null }, { ...one, cost: 0.5 }])).toEqual({ requests: 4, prompt: 200, cached: 160, written: 10, time: 2000, cost: 0.5 });
	expect(sum([{ ...one, cost: null }]).cost).toBeNull();
	expect(sum([]).requests).toBe(0);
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

test("what waits for the user is first, then what was used last", () => {
	const list = [["old", "waitsForYou", 1], ["done", "idle", 4], ["now", "working", 5], ["new", "waitsForYou", 3]].map(([id, state, updated]) => ({ id, state, updated }) as SessionInfo);
	expect(inOrder(list).map(({ id }) => id)).toEqual(["new", "old", "now", "done"]);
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
