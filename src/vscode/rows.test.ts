import { expect, test } from "bun:test";
import type { Provider, SessionInfo } from "../api";
import { madeUpSession } from "../testing";
import { ago, iconOf, inOrder, type Row, rowsOf } from "./rows";

const now = new Date(2026, 5, 15, 12).getTime();
const HOUR = 3_600_000;
const session = (id: string, fields: Partial<SessionInfo> = {}) =>
	madeUpSession({ id, title: id, state: "idle", updated: now, ...fields });
const drawn = (rows: Row[]): unknown[] =>
	rows.map((row) => {
		const name =
			row.type === "session" ? row.info.id
			: row.type === "project" ? row.project.name
			: row.type === "job" ? row.job.title : row.name;
		return row.rows.length ? [name, ...drawn(row.rows)] : name;
	});

test("projects by name, then the others by when they were used, the newest first", () => {
	const projects = [{ id: "2", name: "shop", folder: "" }, { id: "1", name: "Garden", folder: "" }];
	const rows = rowsOf([
		session("a", { updated: now - 1 * HOUR }), session("b"),
		session("c", { updated: now - 20 * HOUR }), session("d", { updated: now - 90 * HOUR }),
		session("e", { updated: now - 9000 * HOUR }), session("f", { project: "2" }), session("g", { project: "gone" }),
	], projects, now);
	expect(drawn(rows)).toEqual(
		["Garden", ["shop", "f"], ["Today", "b", "g", "a"], ["Yesterday", "c"], ["Last 7 Days", "d"], ["Older", "e"]],
	);
	expect(inOrder(rows).map(({ id }) => id).join("")).toBe("fbgacde");
});

test("what waits or works comes first, for the sake of a sub session too", () => {
	const rows = rowsOf([
		session("new"), session("old", { updated: now - 900 * HOUR }), session("under", { parent: "old", state: "waitsForYou" }),
		session("works", { state: "working" }), session("bad", { state: "failed" }),
	], [], now);
	expect(drawn(rows)).toEqual([["Now", ["old", "under"], "works"], ["Today", "new", "bad"]]);
});

test("a sub session stands under its parent, also of another project; jobs stand first", () => {
	const job = { id: "j", kind: "command" as const, title: "npm test", since: now, until: null, log: null };
	const sessions = [session("a", { project: "1", jobs: [job] }), session("b", { parent: "a" }), session("c", { parent: "b" })];
	const rows = rowsOf(sessions, [
		{ id: "1", name: "one", folder: "" },
	], now);
	expect(drawn(rows)).toEqual([["one", ["a", "npm test", ["b", "c"]]]]);
});

test("a parent that is gone, or parents in a ring, hide no session", () => {
	const ring = [
		session("a", { parent: "b" }), session("b", { parent: "a" }), session("c", { parent: "gone" }),
		session("d", { parent: "a" }), session("e", { parent: "e" }),
	];
	expect(inOrder(rowsOf(ring, [], now)).map(({ id }) => id).sort()).toEqual(["a", "b", "c", "d", "e"]);
});

test("5,000 sessions are sorted well within a drawing", () => {
	const many = Array.from(
		{ length: 5_000 }, (_, at) => session(`${at}`, { updated: now - at * HOUR, parent: at % 3 ? `${at - 1}` : null }),
	);
	const begun = performance.now();
	expect(inOrder(rowsOf(many, [], now))).toHaveLength(5_000);
	expect(performance.now() - begun).toBeLessThan(200);
});

test("a provider's icon", () => {
	const icon = (known: string, url = "", local = false) =>
		iconOf(
			{ id: "", name: "", known, values: { url }, secrets: [] } satisfies Provider,
			{ id: known, name: "", about: "", local, keyPage: "", fields: [] },
		);
	expect(["anthropic", "openrouter", "google", "vertex", "azure", "groq"].map((known) => icon(known))).toEqual([
		"claude", "openrouter", "gemini", "gemini", "openai", "cloud",
	]);
	const own = (...urls: string[]) => urls.map((url) => icon("custom", url)).join();
	expect(own("http://localhost:1/v1", "http://192.168.1.5", "http://nas/v1", "http://[::1]:8")).toBe("local,local,local,local");
	expect(own("https://api.example.com/v1", "http://172.40.0.1", "nonsense")).toBe("cloud,cloud,cloud");
	expect(icon("ollama", "", true)).toBe("local");
});

test("how long ago", () => {
	const said = [0, 59_000, 90_000, 3 * HOUR, 50 * HOUR, -5000].map((past) => ago(now - past, now));
	expect(said).toEqual(["now", "now", "1 min", "3 h", "2 d", "now"]);
});
