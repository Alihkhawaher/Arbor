// Fork: what the session memory's tab and the settings page read (fork-memory-page.ts), on a made-up memory.
import * as crypto from "node:crypto"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { loadSqliteDb } from "@cline/shared/db"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryLine } from "./fork-memory-extract"
import { answerMemoryPage, type MemoryPageDeps, type MemoryPageReply, type MemoryPageRequest } from "./fork-memory-page"
import { MemoryStore } from "./fork-memory-store"

const T = Date.parse("2026-12-20T12:00:00Z")
const MINUTE = 60_000

describe("the session memory's tab", () => {
	let dir: string
	let file: string
	let store: MemoryStore | undefined
	let enabled: boolean
	const openSession = vi.fn(async (_taskId: string) => {})

	const deps = (): MemoryPageDeps => ({ file: () => file, enabled: () => enabled, indexing: () => undefined, openSession })

	async function ask<K extends MemoryPageReply["type"]>(request: MemoryPageRequest, type: K) {
		const reply = await answerMemoryPage(request, deps())
		expect(reply?.type, JSON.stringify(reply)).toBe(type)
		return reply as Extract<MemoryPageReply, { type: K }>
	}

	/** A made-up session: each turn is what the user said, one step and the answer. */
	function add(
		id: string,
		options: { at: number; turns?: number; project?: string; folder?: string; rootId?: string; say?: string },
	) {
		const lines: MemoryLine[] = []
		for (let turn = 0; turn < (options.turns ?? 1); turn++) {
			const at = options.at + turn * MINUTE
			lines.push(
				{ key: `${turn}:user`, turn, kind: "user", at, text: `${options.say ?? "question"} ${turn} of ${id}` },
				{ key: `${turn}:steps`, turn, kind: "steps", at, text: `run_commands {"commands":["step ${turn}"]}` },
				{ key: `${turn}:assistant`, turn, kind: "assistant", at, text: `answer ${turn} of ${id}` },
			)
		}
		store?.indexFile(
			`/made-up/${id}`,
			"1",
			{
				sessionId: id,
				rootId: options.rootId,
				title: `Title of ${id}`,
				folder: options.folder ?? "/work/shop",
				project: options.project,
				startedMs: options.at,
			},
			lines,
		)
	}

	const digest = (name: string) =>
		fs.existsSync(name) ? crypto.createHash("sha256").update(fs.readFileSync(name)).digest("hex") : "none"

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-memory-page-"))
		file = path.join(dir, "arbor", "memory.db")
		enabled = true
		openSession.mockClear()
		store = new MemoryStore(file)
	})
	afterEach(() => {
		store?.close()
		fs.rmSync(dir, { recursive: true, force: true })
	})

	it("says whether the memory is on, what it holds and its size, with the projects", async () => {
		add("s1", { at: T, turns: 2, project: "Shop" })
		add("s2", { at: T, folder: "/work/other" })
		add("s3", { at: T, project: "Shop", folder: "/work/other" })
		const { status, places } = await ask({ type: "status" }, "status")
		expect(status).toMatchObject({ enabled: true, state: "ready", sessions: 3, entries: 12 })
		expect(status.bytes).toBeGreaterThanOrEqual(fs.statSync(file).size)
		expect(places).toEqual([
			{ place: "Shop", sessions: 2 },
			{ place: "/work/other", sessions: 1 },
		])
	})

	it("still shows what was kept when the memory is off", async () => {
		add("s1", { at: T })
		enabled = false
		expect((await ask({ type: "status" }, "status")).status).toMatchObject({ enabled: false, state: "ready", entries: 3 })
		expect((await ask({ type: "sessions" }, "sessions")).rows).toHaveLength(1)
	})

	it("has nothing to show before there is a memory, and creates none", async () => {
		file = path.join(dir, "not-there", "memory.db")
		const { status, places } = await ask({ type: "status" }, "status")
		expect(status).toEqual({ enabled: true, state: "none", sessions: 0, entries: 0, bytes: 0, indexing: undefined })
		expect(places).toEqual([])
		expect((await ask({ type: "sessions" }, "sessions")).rows).toEqual([])
		expect((await ask({ type: "search", query: "anything" }, "hits")).rows).toEqual([])
		await ask({ type: "session", sessionId: "s1" }, "error")
		expect(fs.existsSync(path.dirname(file))).toBe(false)
	})

	it("lists sessions by their newest entry, in pages, each once", async () => {
		for (let i = 0; i < 130; i++) {
			// Every five share a time, so a page ends between equals.
			add(`s${String(i).padStart(3, "0")}`, { at: T + Math.floor(i / 5) * MINUTE })
		}
		add("old-but-used", { at: T - 1000 * MINUTE, turns: 2000 })
		const seen: string[] = []
		let after: { lastMs: number; sessionId: string } | undefined
		const sizes: number[] = []
		for (;;) {
			const page = await ask({ type: "sessions", after }, "sessions")
			expect(page.first).toBe(!after)
			sizes.push(page.rows.length)
			seen.push(...page.rows.map((r) => r.sessionId))
			const last = page.rows[page.rows.length - 1]
			after = { lastMs: last.lastMs, sessionId: last.sessionId }
			if (!page.more) {
				break
			}
		}
		expect(sizes).toEqual([60, 60, 11])
		expect(new Set(seen).size).toBe(131)
		expect(seen.slice(0, 2)).toEqual(["old-but-used", "s129"])
	})

	it("lists one project's sessions, by its exact name", async () => {
		add("s1", { at: T, project: "Shop" })
		add("s2", { at: T, project: "Shop two" })
		add("s3", { at: T, folder: "/work/Shop" })
		expect((await ask({ type: "sessions", place: "Shop" }, "sessions")).rows).toMatchObject([
			{ sessionId: "s1", title: "Title of s1", project: "Shop", entries: 3, startedMs: T, lastMs: T },
		])
		expect((await ask({ type: "sessions", place: "/work/Shop" }, "sessions")).rows.map((r) => r.sessionId)).toEqual(["s3"])
		const hits = await ask({ type: "search", query: "question", place: "Shop" }, "hits")
		expect(hits.rows.map((r) => r.sessionId)).toEqual(["s1"])
	})

	it("searches as the model's tool does, in pages, by kind", async () => {
		add("s1", { at: T, turns: 100, say: "frobnicator" })
		const ids: number[] = []
		let after: { at: number; id: number } | undefined
		do {
			const page = await ask({ type: "search", query: "NICATOR s1", after }, "hits")
			ids.push(...page.rows.map((r) => r.id))
			after = page.next
		} while (after)
		expect(ids).toHaveLength(100)
		expect(new Set(ids).size).toBe(100)
		expect(store?.search({ query: "NICATOR s1", limit: 5 }).hits.map((h) => h.id)).toEqual(ids.slice(0, 5))
		expect((await ask({ type: "search", query: "frobnicator", kind: "assistant" }, "hits")).rows).toEqual([])
		expect((await ask({ type: "search", query: "no such words" }, "hits")).rows).toEqual([])
	})

	it("goes on with older entries after a search was cut", async () => {
		// More rows than one search looks through hold the pieces of "abcd" but not the word; the oldest has it.
		const db = loadSqliteDb(file)
		db.exec(`BEGIN;
			INSERT INTO entries (session_id, kind, at, text) VALUES ('s1', 'user', 1, 'the abcd');
			WITH RECURSIVE n(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i <= 54000)
				INSERT INTO entries (session_id, kind, at, text) SELECT 's1', 'user', i, 'abc bcd' FROM n;
			COMMIT`)
		db.close?.()
		const cut = await ask({ type: "search", query: "abcd" }, "hits")
		expect(cut).toMatchObject({ rows: [], truncated: true })
		expect(cut.next).toBeDefined()
		const older = await ask({ type: "search", query: "abcd", after: cut.next }, "hits")
		expect(older).toMatchObject({ truncated: false, rows: [{ at: 1 }] })
		expect(older.next).toBeUndefined()
	})

	it("reads a session from its start, in pages, by kind", async () => {
		add("s1", { at: T, turns: 20 })
		const first = await ask({ type: "session", sessionId: "s1" }, "session")
		expect(first.session).toMatchObject({ title: "Title of s1", entries: 60 })
		expect(first.entries).toHaveLength(40)
		expect(first.entries.slice(0, 3).map((e) => e.kind)).toEqual(["user", "steps", "assistant"])
		expect(first).toMatchObject({ more: true, first: true })
		const rest = await ask({ type: "session", sessionId: "s1", after: first.entries[39].id }, "session")
		expect(rest).toMatchObject({ more: false, first: false })
		expect(new Set([...first.entries, ...rest.entries].map((e) => e.id)).size).toBe(60)
		const said = await ask({ type: "session", sessionId: "s1", kind: "user" }, "session")
		expect(said.entries).toHaveLength(20)
	})

	it("opens an entry in full with its neighbours; a list shows its start", async () => {
		add("s1", { at: T, turns: 3, say: "long ".repeat(1000) })
		const { entries } = await ask({ type: "session", sessionId: "s1" }, "session")
		expect(entries[3]).toMatchObject({ kind: "user", clipped: true })
		expect(entries[3].text.length).toBeLessThan(1300)
		const opened = await ask({ type: "entry", id: entries[3].id }, "entry")
		expect(opened.session.sessionId).toBe("s1")
		expect(opened.entries).toHaveLength(7)
		expect(opened.entries[3]).toMatchObject({ id: entries[3].id, clipped: false })
		expect(opened.entries[3].text).toContain("1 of s1")
		expect(opened.entries[0].clipped).toBe(true)
		expect((await ask({ type: "text", id: entries[0].id }, "text")).text).toContain("0 of s1")
	})

	it("shows browser requests of a session that has no turn yet", async () => {
		store?.addNetwork("s-new", [{ method: "GET", url: "http://shop.test/cart", status: 500, type: "xhr", at: T }])
		const [hit] = (await ask({ type: "search", query: "cart" }, "hits")).rows
		const opened = await ask({ type: "entry", id: hit.id }, "entry")
		expect(opened.session).toMatchObject({ sessionId: "s-new", rootId: "s-new", title: "" })
	})

	it("opens the session an entry came from; a subagent's in its task", async () => {
		add("s1", { at: T })
		add("s1-agent", { at: T, rootId: "s1" })
		await ask({ type: "open", sessionId: "s1" }, "opened")
		await ask({ type: "open", sessionId: "s1-agent" }, "opened")
		expect(openSession.mock.calls).toEqual([["s1"], ["s1"]])
		openSession.mockRejectedValueOnce(new Error("Task not found in history: s1"))
		expect((await ask({ type: "open", sessionId: "s1", seq: 7 }, "error")).seq).toBe(7)
	})

	it("refuses what isn't a proper question, and says which it answers", async () => {
		add("s1", { at: T })
		const bad = [
			{ type: "search", query: "   " },
			{ type: "search", query: "x".repeat(501) },
			{ type: "search", query: "question", kind: "secrets" },
			{ type: "search", query: "question", after: { at: "now", id: 1 } },
			{ type: "session", sessionId: "" },
			{ type: "session", sessionId: { $ne: 1 } },
			{ type: "sessions", after: { lastMs: Number.NaN, sessionId: "s1" } },
			{ type: "entry", id: "1; DROP TABLE entries" },
			{ type: "entry", id: 999_999 },
			{ type: "text", id: -1 },
			{ type: "open" },
		]
		for (const [seq, request] of bad.entries()) {
			const reply = await answerMemoryPage({ ...request, seq } as unknown as MemoryPageRequest, deps())
			expect(reply, JSON.stringify(request)).toMatchObject({ type: "error", seq })
		}
		expect(await answerMemoryPage({ type: "delete" } as unknown as MemoryPageRequest, deps())).toBeUndefined()
		expect(await answerMemoryPage(null as unknown as MemoryPageRequest, deps())).toMatchObject({ type: "error" })
		expect(openSession).not.toHaveBeenCalled()
		expect((await ask({ type: "status" }, "status")).status.entries).toBe(3)
	})

	describe("beside the sessions that use the memory", () => {
		const everything: MemoryPageRequest[] = [
			{ type: "status" },
			{ type: "sessions" },
			{ type: "search", query: "question" },
			{ type: "session", sessionId: "s1" },
			{ type: "entry", id: 1 },
			{ type: "text", id: 1 },
		]

		it("answers while a session writes, and a session can write while it reads", async () => {
			add("s1", { at: T })
			const writer = loadSqliteDb(file)
			writer.exec("BEGIN IMMEDIATE; DELETE FROM entries")
			for (const request of everything) {
				expect((await answerMemoryPage(request, deps()))?.type).not.toBe("error")
			}
			expect((await ask({ type: "status" }, "status")).status.entries).toBe(3)
			writer.exec("ROLLBACK")
			writer.close?.()

			const reader = MemoryStore.openToRead(file)
			expect(reader?.stats().entries).toBe(3)
			add("s2", { at: T })
			expect(reader?.stats().entries).toBe(6)
			expect(() => (reader as MemoryStore).forgetRoot("s1")).toThrow(/readonly/i)
			reader?.close()
		})

		it("changes nothing in the file or its log, also with no session open", async () => {
			add("s1", { at: T })
			// As a window that was killed leaves it: a log not yet written into the file.
			const copy = path.join(dir, "copy.db")
			for (const end of ["", "-wal"]) {
				fs.copyFileSync(file + end, copy + end)
			}
			file = copy
			const before = [digest(copy), digest(`${copy}-wal`)]
			expect(before).not.toContain("none")
			for (const request of everything) {
				expect((await answerMemoryPage(request, deps()))?.type).not.toBe("error")
			}
			expect([digest(copy), digest(`${copy}-wal`)]).toEqual(before)
		})

		it("leaves another version's memory and a damaged one as they are", async () => {
			const other = path.join(dir, "other.db")
			const db = loadSqliteDb(other)
			db.exec("CREATE TABLE entries (id INTEGER); PRAGMA user_version = 99")
			db.close?.()
			const damaged = path.join(dir, "damaged.db")
			fs.writeFileSync(damaged, "not a database ".repeat(500))
			for (const [name, state] of [
				[other, "none"],
				[damaged, "unreadable"],
			]) {
				file = name
				const before = digest(name)
				expect((await ask({ type: "status" }, "status")).status.state).toBe(state)
				await answerMemoryPage({ type: "sessions" }, deps())
				expect(digest(name)).toBe(before)
			}
		})
	})
})
