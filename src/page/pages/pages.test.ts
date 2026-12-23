import { expect, test } from "bun:test";
import { round } from "../parts/bars";
import type { SessionInfo } from "../../api";
import { since } from "../say";
import { marked } from "./memory";
import { inOrder } from "./sessions";
import { dayOf, daysUntil, sum } from "./stats";

const one = { requests: 2, prompt: 100, cached: 80, written: 5, time: 1000 };

test("sums: a cost only where one is known", () => {
	expect(sum([{ ...one, cost: null }, { ...one, cost: 0.5 }])).toEqual({ requests: 4, prompt: 200, cached: 160, written: 10, time: 2000, cost: 0.5 });
	expect(sum([{ ...one, cost: null }]).cost).toBeNull();
	expect(sum([]).requests).toBe(0);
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
