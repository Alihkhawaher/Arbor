// Fork: session memory: made-up sessions on disk, indexed, searched and read back.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { extractMemoryLines } from "./fork-memory-extract"
import { MemoryIndexer } from "./fork-memory-indexer"
import { MAX_NETWORK_ROWS, MemoryStore } from "./fork-memory-store"
import { createMemoryTools } from "./fork-memory-tools"

const dirs: string[] = []
const stores: MemoryStore[] = []

afterEach(() => {
	for (const store of stores.splice(0)) {
		store.close()
	}
	for (const dir of dirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true })
	}
})

const DAY = 86_400_000
const NOW = Date.parse("2026-12-20T12:00:00Z")

function tempDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-memory-"))
	dirs.push(dir)
	return dir
}

function openStore(file: string): MemoryStore {
	const store = new MemoryStore(file)
	stores.push(store)
	return store
}

type Msg = Record<string, unknown>

const user = (text: string, ts: number, id?: string): Msg => ({
	role: "user",
	id,
	ts,
	content: [{ type: "text", text: `<user_input mode="act" date="2026-12-20">${text}</user_input>` }],
})
const answer = (text: string, ts: number): Msg => ({ role: "assistant", ts, content: [{ type: "text", text }] })
const call = (id: string, name: string, input: Record<string, unknown>, ts: number): Msg => ({
	role: "assistant",
	ts,
	content: [{ type: "tool_use", id, name, input }],
})
const result = (id: string, name: string, content: string, ts: number): Msg => ({
	role: "user",
	ts,
	content: [{ type: "tool_result", tool_use_id: id, name, content }],
})

/** Writes a made-up session as Cline 4.x keeps it: a manifest and a messages file in its own folder. */
function writeSession(
	sessionsDir: string,
	id: string,
	options: { title: string; cwd: string; startedMs: number; messages: Msg[] },
): string {
	const dir = path.join(sessionsDir, id)
	fs.mkdirSync(dir, { recursive: true })
	fs.writeFileSync(
		path.join(dir, `${id}.json`),
		JSON.stringify({
			version: 1,
			session_id: id,
			started_at: new Date(options.startedMs).toISOString(),
			cwd: options.cwd,
			workspace_root: options.cwd,
			prompt: "made-up",
			metadata: { title: options.title },
		}),
	)
	const file = path.join(dir, `${id}.messages.json`)
	fs.writeFileSync(file, JSON.stringify({ version: 1, sessionId: id, agent: "lead", messages: options.messages }))
	return file
}

/** Three made-up sessions: an English one with tools, an Arabic one, and an older one in another project. */
function fixture() {
	const root = tempDir()
	const sessionsDir = path.join(root, "sessions")
	const t = NOW - 2 * DAY
	writeSession(sessionsDir, "s-parser", {
		title: "Fix the frobnicator parser",
		cwd: "/work/parser",
		startedMs: t,
		messages: [
			user("The frobnicator parser crashes on empty input", t, "m1"),
			call("c1", "read_files", { paths: ["src/parser.ts"] }, t + 1000),
			result("c1", "read_files", "SECRET FILE BODY export function parse() {}", t + 2000),
			call("c2", "editor", { path: "src/parser.ts", new_text: "x".repeat(5000) }, t + 3000),
			result("c2", "editor", "Edited lines 10-12", t + 4000),
			call("c3", "run_commands", { commands: ["npm test"] }, t + 5000),
			result("c3", "run_commands", "12 passing, 0 failing", t + 6000),
			{ role: "assistant", ts: t + 7000, content: [{ type: "thinking", thinking: "hidden reasoning" }] },
			answer("Fixed: the parser now returns an empty tree for empty input.", t + 8000),
			user("Also bump the version to 2.4.1", t + 60_000, "m2"),
			answer("Version bumped to 2.4.1.", t + 61_000),
		],
	})
	writeSession(sessionsDir, "s-arabic", {
		title: "مراجعة الفاتورة",
		cwd: "/work/invoices",
		startedMs: t + DAY,
		messages: [
			user("راجع الفاتورة رقم ٤٤ للعميل", t + DAY, "a1"),
			answer("تمت مراجعة الفاتورة، المجموع صحيح.", t + DAY + 5000),
		],
	})
	writeSession(sessionsDir, "s-old", {
		title: "Old deploy notes",
		cwd: "/work/infra",
		startedMs: NOW - 40 * DAY,
		messages: [
			user("How do we deploy the frobnicator service?", NOW - 40 * DAY, "o1"),
			answer("With the deploy script.", NOW - 40 * DAY + 1000),
		],
	})
	const store = openStore(path.join(root, "arbor", "memory.db"))
	const indexer = new MemoryIndexer({
		store,
		sessionsDir,
		projectOf: (id) => (id === "s-parser" ? "Parser work" : undefined),
		pause: async () => {},
		liveDelayMs: 10,
	})
	return { root, sessionsDir, store, indexer, dbFile: path.join(root, "arbor", "memory.db") }
}

describe("extractMemoryLines", () => {
	it("keeps what the user said, the steps clipped and the answer, and leaves out file contents and reasoning", () => {
		const t = 1_000
		const lines = extractMemoryLines(
			[
				user("Please fix it", t, "u1"),
				call("c1", "read_files", { paths: ["a.ts"] }, t + 1),
				result("c1", "read_files", "SECRET FILE BODY", t + 2),
				call("c2", "write_to_file", { path: "b.ts", content: "y".repeat(10_000) }, t + 3),
				result("c2", "write_to_file", "ok", t + 4),
				call("c3", "memory_search", { query: "old" }, t + 5),
				result("c3", "memory_search", "#1 an earlier hit", t + 6),
				{ role: "assistant", ts: t + 7, content: [{ type: "thinking", thinking: "hidden reasoning" }] },
				answer("Done.", t + 8),
			],
			0,
		)
		expect(lines.map((l) => l.kind)).toEqual(["user", "steps", "assistant"])
		const [said, steps, done] = lines
		expect(said.text).toBe("Please fix it")
		expect(said.key).toBe("u1:user")
		expect(steps.text).toContain('read_files {"paths":["a.ts"]}')
		expect(steps.text).toContain("→ read_files: (not kept)")
		expect(steps.text).not.toContain("SECRET")
		expect(steps.text).toContain('"content":"<10000 chars>"')
		expect(steps.text).not.toContain("an earlier hit")
		expect(steps.text).not.toContain("memory_search")
		expect(steps.text.length).toBeLessThan(1_000)
		expect(done.text).toBe("Done.")
		expect(lines.some((l) => l.text.includes("hidden reasoning"))).toBe(false)
		// The memory_search call (t + 5, t + 6) left no step, so the steps end at the write's result.
		expect(steps.at).toBe(t + 4)
	})

	it("keeps a compaction summary as a step of its own, not as the user's words", () => {
		const lines = extractMemoryLines(
			[
				{
					role: "user",
					id: "s1",
					ts: 1,
					content: [{ type: "text", text: "Summary text" }],
					metadata: { kind: "compaction_summary", summary: "We fixed the otter parser." },
				},
				user("next", 2, "u2"),
				answer("ok", 3),
			],
			0,
		)
		expect(lines.map((l) => [l.kind, l.text])).toEqual([
			["steps", "[compaction summary] We fixed the otter parser."],
			["user", "next"],
			["assistant", "ok"],
		])
	})

	it("puts a message typed mid-turn into its turn, and starts a new turn at the next one", () => {
		const lines = extractMemoryLines(
			[
				user("first", 1, "u1"),
				call("c1", "run_commands", { commands: ["ls"] }, 2),
				{
					role: "user",
					ts: 3,
					content: [
						{ type: "tool_result", tool_use_id: "c1", name: "run_commands", content: "a.txt" },
						{ type: "text", text: "and also check b" },
					],
				},
				answer("ok", 4),
				user("second", 5, "u2"),
			],
			0,
		)
		expect(lines.filter((l) => l.kind === "user").map((l) => l.text)).toEqual(["first\n\nand also check b", "second"])
		expect(lines.find((l) => l.kind === "steps")?.text).toContain("→ run_commands: a.txt")
	})
})

describe("MemoryStore and MemoryIndexer", () => {
	it("backfills made-up sessions and finds words, parts of words and Arabic, newest first", async () => {
		const { store, indexer } = fixture()
		await indexer.start()
		indexer.dispose()
		expect(store.stats().sessions).toBe(3)
		expect(indexer.progress).toMatchObject({ running: false, done: 3, total: 3 })

		const hits = store.search({ query: "frobnicator" }).hits
		expect(hits.map((h) => h.sessionId)).toEqual(["s-parser", "s-old"])
		expect(hits[0]).toMatchObject({ kind: "user", title: "Fix the frobnicator parser", project: "Parser work" })

		// Parts of words, any case.
		expect(store.search({ query: "FROBNIC pars" }).hits.map((h) => h.sessionId)).toEqual(["s-parser"])
		// Every word must match.
		expect(store.search({ query: "frobnicator deploy" }).hits.map((h) => h.sessionId)).toEqual(["s-old"])
		// Arabic, a whole word and a part of one.
		expect(store.search({ query: "الفاتورة" }).hits.map((h) => h.kind)).toEqual(["assistant", "user"])
		expect(store.search({ query: "فاتو عميل" }).hits).toHaveLength(1)
		// Words under three letters (no trigram): found by a scan.
		expect(store.search({ query: "٤٤" }).hits.map((h) => h.sessionId)).toEqual(["s-arabic"])
		expect(store.search({ query: "2.4" }).hits.map((h) => h.kind)).toEqual(["assistant", "user"])
		// What a tool read whole was never kept.
		expect(store.search({ query: "SECRET FILE" }).hits).toEqual([])
		expect(store.search({ query: "xxxxxxxx" }).hits).toEqual([])
		// The command's output was.
		expect(store.search({ query: "12 passing" }).hits[0].kind).toBe("steps")
	})

	it("filters by project or folder, days, kind and session", async () => {
		const { store, indexer } = fixture()
		await indexer.start()
		indexer.dispose()
		expect(store.search({ query: "frobnicator", project: "parser work" }).hits.map((h) => h.sessionId)).toEqual(["s-parser"])
		expect(store.search({ query: "frobnicator", project: "infra" }).hits.map((h) => h.sessionId)).toEqual(["s-old"])
		expect(store.search({ query: "frobnicator", days: 7 }, NOW).hits.map((h) => h.sessionId)).toEqual(["s-parser"])
		expect(store.search({ query: "parser", kind: "assistant" }).hits.map((h) => h.kind)).toEqual(["assistant"])
		expect(store.search({ query: "the", session: "s-old" }).hits.every((h) => h.sessionId === "s-old")).toBe(true)
		const limited = store.search({ query: "e", limit: 2 })
		expect(limited.hits).toHaveLength(2)
		expect(limited.more).toBe(true)
	})

	it("memory_read opens a line whole and its neighbours in order", async () => {
		const { store, indexer } = fixture()
		await indexer.start()
		indexer.dispose()
		const hit = store.search({ query: "12 passing" }).hits[0]
		const entry = store.read(hit.id)
		expect(entry?.text).toContain('editor {"path":"src/parser.ts","new_text":"<5000 chars>"}')
		const around = store.around(hit.id, 2)
		expect(around.map((e) => e.kind)).toEqual(["user", "steps", "assistant", "user"])
		expect(around[1].id).toBe(hit.id)
		expect(store.read(999_999)).toBeUndefined()
	})

	it("indexes a turn that ends, once, and skips files that haven't changed", async () => {
		const { store, indexer, sessionsDir } = fixture()
		await indexer.start()
		const before = store.stats().entries
		expect(await indexer.indexSessionDir("s-arabic")).toBe(0)

		const t = NOW
		writeSession(sessionsDir, "s-arabic", {
			title: "مراجعة الفاتورة",
			cwd: "/work/invoices",
			startedMs: NOW - DAY,
			messages: [
				user("راجع الفاتورة رقم ٤٤ للعميل", NOW - DAY, "a1"),
				answer("تمت مراجعة الفاتورة، المجموع صحيح.", NOW - DAY + 5000),
				user("Now send the quarterly zebra report", t, "a2"),
				answer("Sent.", t + 1000),
			],
		})
		indexer.sessionChanged("s-arabic")
		indexer.sessionChanged("s-arabic")
		await new Promise((resolve) => setTimeout(resolve, 200))
		indexer.dispose()
		expect(store.stats().entries).toBe(before + 2)
		expect(store.search({ query: "zebra" }).hits.map((h) => h.sessionId)).toEqual(["s-arabic"])
	})

	it("indexes a subagent's own messages under its task", async () => {
		const { store, indexer, sessionsDir } = fixture()
		fs.writeFileSync(
			path.join(sessionsDir, "s-parser", "agent-7.messages.json"),
			JSON.stringify({
				version: 1,
				sessionId: "agent-7",
				agent: "subagent",
				messages: [user("Count the walrus tokens", NOW, "w1")],
			}),
		)
		await indexer.start()
		indexer.dispose()
		const hit = store.search({ query: "walrus" }).hits[0]
		expect(hit).toMatchObject({ sessionId: "agent-7", title: "Fix the frobnicator parser › subagent agent-7" })
		expect(store.search({ query: "walrus", session: "s-parser" }).hits).toHaveLength(1)
		expect(store.rootOf("agent-7")).toBe("s-parser")
	})

	it("is rebuilt from the sessions after its file is deleted, and forgets a deleted task", async () => {
		const first = fixture()
		await first.indexer.start()
		first.indexer.dispose()
		const count = first.store.stats().entries
		first.store.close()
		stores.splice(stores.indexOf(first.store), 1)
		for (const end of ["", "-wal", "-shm"]) {
			fs.rmSync(first.dbFile + end, { force: true })
		}

		const store = openStore(first.dbFile)
		expect(store.stats().entries).toBe(0)
		const indexer = new MemoryIndexer({ store, sessionsDir: first.sessionsDir, pause: async () => {} })
		await indexer.start()
		expect(store.stats().entries).toBe(count)
		expect(store.search({ query: "frobnicator" }).hits).toHaveLength(2)

		fs.rmSync(path.join(first.sessionsDir, "s-old"), { recursive: true })
		await indexer.backfill()
		indexer.dispose()
		expect(store.search({ query: "frobnicator" }).hits.map((h) => h.sessionId)).toEqual(["s-parser"])
	})

	it("keeps browser requests, searchable with kind network", () => {
		const root = tempDir()
		const store = openStore(path.join(root, "memory.db"))
		store.addNetwork("s-web", [
			{
				method: "get",
				url: "http://localhost:5173/api/users",
				status: 500,
				statusText: "Internal Server Error",
				type: "fetch",
				ms: 41.6,
				size: 2048,
				at: NOW,
			},
			{
				method: "GET",
				url: "http://localhost:5173/logo.svg",
				status: 200,
				type: "image",
				at: new Date(NOW + 1000).toISOString(),
			},
			{
				method: "POST",
				url: "http://localhost:5173/api/login",
				type: "xhr",
				failure: "net::ERR_CONNECTION_REFUSED",
				at: NOW + 2000,
			},
		])
		const hits = store.search({ query: "api", kind: "network" }).hits
		expect(hits.map((h) => h.snippet)).toEqual([
			"POST http://localhost:5173/api/login xhr failed: net::ERR_CONNECTION_REFUSED",
			"GET http://localhost:5173/api/users 500 Internal Server Error fetch 42 ms 2.0 KB",
		])
		expect(store.search({ query: "500 users" }).hits).toHaveLength(1)
		expect(store.read(hits[0].id)?.kind).toBe("network")
	})

	it("drops the oldest browser requests past the limit", () => {
		const store = openStore(path.join(tempDir(), "memory.db"))
		const batch = Array.from({ length: MAX_NETWORK_ROWS + 5 }, (_, i) => ({
			method: "GET",
			url: `http://localhost/item/${i}`,
			type: "fetch",
			at: NOW + i,
		}))
		store.addNetwork("s", batch)
		expect(store.stats().network).toBe(MAX_NETWORK_ROWS)
		expect(store.search({ query: "item/0 " }).hits.some((h) => h.snippet.includes("/item/0 "))).toBe(false)
	})

	it("searches a few thousand messages quickly", async () => {
		const root = tempDir()
		const sessionsDir = path.join(root, "sessions")
		const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet"]
		for (let s = 0; s < 100; s++) {
			const t = NOW - s * DAY
			const messages: Msg[] = []
			for (let turn = 0; turn < 15; turn++) {
				const at = t + turn * 60_000
				const w = words[(s + turn) % words.length]
				messages.push(user(`Session ${s} turn ${turn}: work on the ${w} module and its ${w}Handler`, at, `u${turn}`))
				messages.push(call(`c${turn}`, "run_commands", { commands: [`npm test -- ${w}`] }, at + 1000))
				messages.push(result(`c${turn}`, "run_commands", `${turn + 3} passing`, at + 2000))
				messages.push(
					answer(
						`Done with ${w} in session ${s}, turn ${turn}. ${"Lorem ipsum dolor sit amet. ".repeat(10)}`,
						at + 3000,
					),
				)
			}
			writeSession(sessionsDir, `perf-${s}`, { title: `Perf ${s}`, cwd: `/work/p${s % 5}`, startedMs: t, messages })
		}
		writeSession(sessionsDir, "perf-needle", {
			title: "Needle",
			cwd: "/work/needle",
			startedMs: NOW - 99 * DAY,
			messages: [user("the quokka migration plan", NOW - 99 * DAY, "n1")],
		})
		const store = openStore(path.join(root, "memory.db"))
		const indexer = new MemoryIndexer({ store, sessionsDir, pause: async () => {} })
		const built = performance.now()
		await indexer.start()
		indexer.dispose()
		const buildMs = performance.now() - built
		expect(store.stats().entries).toBe(100 * 15 * 3 + 1)

		const started = performance.now()
		const rare = store.search({ query: "quokka" })
		const common = store.search({ query: "foxtrot handler", limit: 20 })
		const filtered = store.search({ query: "passing", kind: "steps", project: "p3", days: 30 }, NOW)
		const short = store.search({ query: "turn 7:", limit: 5 })
		const searchMs = performance.now() - started
		expect(rare.hits.map((h) => h.sessionId)).toEqual(["perf-needle"])
		expect(common.hits).toHaveLength(20)
		expect(common.hits[0].at).toBeGreaterThanOrEqual(common.hits[19].at)
		expect(filtered.hits.length).toBeGreaterThan(0)
		expect(filtered.hits.every((h) => h.kind === "steps" && h.folder === "/work/p3")).toBe(true)
		expect(short.hits).toHaveLength(5)
		expect(buildMs).toBeLessThan(20_000)
		expect(searchMs).toBeLessThan(1_000)
	})
})

describe("a large session", () => {
	it("an 8 MB messages file is indexed, and indexed again after one more turn, quickly", async () => {
		const root = tempDir()
		const sessionsDir = path.join(root, "sessions")
		const messages: Msg[] = []
		const t = NOW - DAY
		for (let turn = 0; turn < 600; turn++) {
			const at = t + turn * 60_000
			messages.push(user(`Turn ${turn}: refactor module ${turn}`, at, `u${turn}`))
			messages.push(call(`r${turn}`, "read_files", { paths: [`src/m${turn}.ts`] }, at + 1))
			messages.push(result(`r${turn}`, "read_files", "x".repeat(8_000), at + 2))
			messages.push(call(`e${turn}`, "editor", { path: `src/m${turn}.ts`, new_text: "y".repeat(4_000) }, at + 3))
			messages.push(result(`e${turn}`, "editor", "Edited", at + 4))
			messages.push(answer(`Refactored module ${turn}.`, at + 5))
		}
		const file = writeSession(sessionsDir, "big", { title: "Big", cwd: "/work/big", startedMs: t, messages })
		const size = fs.statSync(file).size
		expect(size).toBeGreaterThan(7_000_000)
		const store = openStore(path.join(root, "memory.db"))
		const indexer = new MemoryIndexer({ store, sessionsDir, pause: async () => {} })
		let started = performance.now()
		await indexer.indexSessionDir("big")
		const firstMs = performance.now() - started
		messages.push(user("Turn 600: one more", NOW, "u600"), answer("Done with the walrus.", NOW + 1))
		writeSession(sessionsDir, "big", { title: "Big", cwd: "/work/big", startedMs: t, messages })
		started = performance.now()
		const changed = await indexer.indexSessionDir("big")
		const againMs = performance.now() - started
		indexer.dispose()
		// bun:sqlite can count a no-op upsert as the last change; node:sqlite gives 2.
		expect(changed).toBeGreaterThanOrEqual(2)
		expect(store.search({ query: "walrus" }).hits).toHaveLength(1)
		console.log(
			`[memory] ${(size / 1e6).toFixed(1)} MB session: first index ${firstMs.toFixed(0)} ms, after one more turn ${againMs.toFixed(0)} ms`,
		)
		expect(againMs).toBeLessThan(1_500)
	})
})

describe("memory tools", () => {
	it("memory_search and memory_read answer the model in plain text", async () => {
		const { store, indexer } = fixture()
		await indexer.start()
		indexer.dispose()
		const [search, read] = createMemoryTools({ store: () => store, settle: async () => true })
		expect(search.name).toBe("memory_search")
		const caller = { sessionId: "s-new", agentId: "a", conversationId: "c", iteration: 1 }
		const context = caller as never
		const found = String(await search.execute({ query: "frobnicator", kind: "user" } as never, context))
		expect(found).toMatch(/^2 hit\(s\), newest first:/)
		expect(found).toContain('user in "Fix the frobnicator parser" [Parser work]')
		const id = Number(/#(\d+)/.exec(found)?.[1])
		const opened = String(await read.execute({ id, around: 1 } as never, context))
		expect(opened).toContain(`>> #${id}`)
		expect(opened).toContain("The frobnicator parser crashes on empty input")
		expect(String(await search.execute({ query: "nothing-like-this" } as never, context))).toMatch(/^No hits/)
		// The calling session is left out, unless it is named.
		const own = { ...caller, sessionId: "s-parser" } as never
		expect(String(await search.execute({ query: "frobnicator" } as never, own))).toMatch(/^1 hit\(s\)/)
		expect(String(await search.execute({ query: "frobnicator", session: "s-parser" } as never, own))).toMatch(
			/^1 hit\(s\).*\n.*Fix the frobnicator parser/,
		)
		expect(String(await read.execute({ id: 999_999 } as never, context))).toBe("No line #999999 in the memory.")
		await expect(search.execute({ query: "x", kind: "bogus" } as never, context)).rejects.toThrow(/kind/)
	})

	it("puts the start view in memory_search's description only when asked", async () => {
		const { store, indexer } = fixture()
		await indexer.start()
		indexer.dispose()
		const none = createMemoryTools({ store: () => store })[0]
		expect(none.description).not.toContain("Newest lines")
		const lines = store.newest(2, { folder: "/work/parser" })
		expect(lines.map((e) => e.text)).toEqual(["Also bump the version to 2.4.1", "Version bumped to 2.4.1."])
		expect(store.newest(5, { folder: "/work/parser", excludeSession: "s-parser" })).toEqual([])
	})
})
