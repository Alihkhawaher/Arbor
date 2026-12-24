/** What the Arbor before this one left behind comes along: read by the code of the extension, without VS Code. */

import { execFile, spawn } from "node:child_process"
import { createCipheriv, createHash, randomBytes } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { promisify } from "node:util"
import { until, wait } from "../page.mjs"
import { bundle } from "../world.mjs"

/** As `src/vscode/index.ts` does it at the first start: opens the program with the old vault, moves, and closes. */
const MOVER = `import { existsSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { oldFolder, openArbor } from "@/program"
import { moveOver } from "@/vscode/move"
const { key, storage, documents, settings } = JSON.parse(process.argv[2])
const data = homedir() + "/.arbor"
const old = oldFolder(homedir(), existsSync(storage) && readdirSync(storage).length > 0)
const given = old && { folder: old, vaultKey: async () => key }
const parts = await openArbor({ data, old: given, files: (part) => "@/" + part + "/files", openLink: async () => {} })
const moved = await moveOver({ data, old, storage, setting: (name) => settings[name], documents: async () => [documents], parts })
const alive = setInterval(() => {}, 1000)
const begun = Date.now()
await parts.close()
console.log(JSON.stringify({ ...moved, problems: parts.problems, closing: Date.now() - begun }))
process.exit()`

const said = (text, ts) => ({ role: "user", ts, content: [{ type: "text", text: `<user_input mode="act">${text}</user_input>` }] })
const answer = (ts, ...content) => ({ role: "assistant", ts, content, modelInfo: { id: "birch-small", provider: "openai-compatible" }, metrics: { inputTokens: 900, outputTokens: 40, cacheReadTokens: 800 } })

/**
 * A database as the old Arbor kept it. `late` fills it on after the last checkpoint: as after a crash, or while it is open, that part is
 * only in the file beside it. Without `late` there is no file beside it, and none may come.
 */
function database(file, fill, late) {
	mkdirSync(dirname(file), { recursive: true })
	const making = `${file}.making`
	const db = new DatabaseSync(making)
	db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0")
	fill(db)
	db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
	late?.(db)
	if (late) for (const end of ["", "-wal", "-shm"]) copyFileSync(making + end, file + end)
	db.close()
	if (!late) copyFileSync(making, file)
	rmSync(making)
}

/** The old vault, with this key. */
function oldVault(file, key, early, late) {
	const put = (values) => (db) => {
		for (const [name, value] of Object.entries(values)) {
			const iv = randomBytes(12)
			const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(name))
			const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
			db.prepare("INSERT INTO secrets VALUES (?, 'text', 'Old one', ?, ?, ?, 1, 2)").run(name, ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64")))
		}
	}
	database(file, (db) => {
		db.exec("CREATE TABLE secrets (name TEXT PRIMARY KEY, kind TEXT, label TEXT, iv TEXT, tag TEXT, data TEXT, added_ms INTEGER, changed_ms INTEGER)")
		put({ "\u0000vault-check": "arbor-vault", ...early })(db)
	}, put(late))
}

/** The old memory: of a chat that is still there, and of one that only the memory knows. */
const oldMemory = (file) => database(file, (db) => {
	db.exec(`PRAGMA user_version = 1;
		CREATE TABLE sessions (session_id TEXT PRIMARY KEY, root_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '', started_ms INTEGER);
		CREATE TABLE entries (id INTEGER PRIMARY KEY, key TEXT UNIQUE, session_id TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL);
		INSERT INTO sessions VALUES ('talk', 'talk', 'Green hats', '', '', 1), ('gone', 'gone', 'Long gone', '', '', 1);
		INSERT INTO entries VALUES (1, 'a', 'talk', 0, 'user', 1, 'The hats are green'), (2, 'b', 'gone', 0, 'user', 1, 'Where is the marigold'), (3, 'c', 'gone', 1, 'assistant', 2, 'In the shed')`)
})

/** Another program that has both open: it wrote just now, and still reads. Answers with what ends it. */
async function holds(vault, memory) {
	const text = `const { DatabaseSync } = require("node:sqlite")
		const [vault, memory] = process.argv.slice(1).map((file) => new DatabaseSync(file))
		for (const db of [vault, memory]) db.exec("PRAGMA wal_autocheckpoint = 0")
		vault.exec("UPDATE secrets SET changed_ms = 3; BEGIN; SELECT * FROM secrets")
		memory.exec("INSERT INTO entries VALUES (4, 'd', 'gone', 2, 'user', 3, 'By the door'); BEGIN; SELECT * FROM entries")
		console.log("held")
		setInterval(() => {}, 1000)`
	const child = spawn(process.execPath, ["-e", text, vault, memory], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] })
	await new Promise((done, fail) => (child.stdout.once("data", done), child.once("exit", () => fail(new Error("Nobody holds the old databases.")))))
	return () => child.kill()
}

/**
 * What began sessions by itself in the old Arbor, in this folder: in files one that is on, one that is off, one that is broken, one that
 * names no folder, one that ran at an event, and what one wrote; and only in its database one made on the command line, and one that was taken away. Their day is far off.
 * Only the one of the command line says that it may change files.
 */
export function oldSchedules(old, folder) {
	const works = `workspaceRoot: ${folder.replaceAll("\\", "/")}`
	const files = {
		"daily.cron.md": `---\nschedule: "0 9 29 2 *"\n${works}\n---\nLook at the felt\n`,
		"off.cron.md": `---\nschedule: "0 10 29 2 *"\n${works}\nenabled: false\n---\nCount the shoes\n`,
		"nowhere.cron.md": '---\nschedule: "0 8 29 2 *"\n---\nLook for the thread\n',
		"broken.cron.md": "no head at all\n",
		"push.event.md": '---\nevent: "git.push"\n---\nLook at what was pushed\n',
		"reports/felt.md": "All felt is there.\n",
	}
	mkdirSync(join(old, "cron/reports"), { recursive: true })
	for (const [name, text] of Object.entries(files)) writeFileSync(join(old, "cron", name), text)
	database(join(old, "data/db/cron.db"), (db) => {
		db.exec(`CREATE TABLE cron_specs (
				spec_id TEXT, source_path TEXT, title TEXT, prompt TEXT, enabled INTEGER, removed INTEGER, trigger_kind TEXT,
				schedule_expr TEXT, event_type TEXT, last_run_at TEXT, workspace_root TEXT, mode TEXT
			);
			INSERT INTO cron_specs VALUES
				('1', 'daily.cron.md', 'daily', 'Look at the felt', 1, 0, 'schedule', '0 9 29 2 *', NULL, NULL, '${folder}', NULL),
				('2', NULL, 'By command', 'Air the shop', 1, 0, 'schedule', '0 11 29 2 *', NULL, NULL, '${folder}', 'act'),
				('3', NULL, 'Taken away', 'x', 1, 1, 'schedule', '0 12 29 2 *', NULL, NULL, '${folder}', 'act')`)
	})
}
/** What each of those with times is in Arbor. */
export const SCHEDULES = { "By command": ["0 11 29 2 *", "Air the shop"], daily: ["0 9 29 2 *", "Look at the felt"], off: ["0 10 29 2 *", "Count the shoes"] }
/** What is wrong with what Arbor says of the schedules that stay behind, if anything. */
export function schedulesWrong(left) {
	const seen = left.filter(({ what }) => what.startsWith("the schedule ")).map(({ what, why }) => [what.slice(14, -1), why])
	const right = [["broken", "doesn't say when"], ["nowhere", "in which folder"], ["push", "git.push"]]
	return seen.length === right.length && right.every(([name, words]) => seen.some((one) => one[0] === name && one[1].includes(words))) ? null : seen
}
/** What is wrong with those that came over: each with its time and message, in Plan mode when it named none, and switched off, as the old Arbor may still run. */
export function schedulesCame(list, wanted = SCHEDULES) {
	const right = Object.entries(wanted).every(([name, [when, text]]) => list.some((one) => one.name === name && one.when === when && one.message.text.trim() === text && (one.mode === "plan") === (name !== "By command") && !one.on && one.next === null))
	return right && list.length === Object.keys(wanted).length ? null : list
}

/** All an old Arbor may have had, with its data in the folder `old`. */
function oldData(w, old, storage, documents) {
	const put = (file, what) => (mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, typeof what === "string" ? what : JSON.stringify(what)))
	const session = (id, prompt, messages, metadata = {}) => {
		put(`${old}/data/sessions/${id}/${id}.json`, { session_id: id, started_at: "2026-11-02T03:04:05.000Z", provider: "openai-compatible", model: "birch-small", cwd: w.project, prompt, metadata })
		put(`${old}/data/sessions/${id}/${id}.messages.json`, { messages })
	}
	put(`${old}/data/settings/providers.json`, { lastUsedProvider: "openai-compatible", providers: {
		"openai-compatible": { settings: { provider: "openai-compatible", apiKey: w.server.key, model: "birch-small", baseUrl: w.server.url } }, strange: { settings: { apiKey: "x" } },
	} })
	put(`${old}/data/settings/cline_mcp_settings.json`, { mcpServers: {
		notes: { type: "stdio", command: process.execPath, args: [join(import.meta.dirname, "../mcp.mjs")], env: { NOTES_KEY: "an old key" }, autoApprove: ["note_down"] },
		resting: { type: "streamableHttp", url: "https://example.invalid/mcp", disabled: true },
	} })
	// What can never come: a project without its folder, and a chat that was cut off long ago.
	put(`${old}/data/arbor/projects.json`, { projects: [{ id: "hats", name: "Hat shop", folder: w.project, createdMs: 1 }, { id: "gone", name: "Shut shop", folder: join(w.folder, "shut"), createdMs: 1 }], members: { talk: "hats" } })
	session("cut", "Cut off in its middle", [])
	put(`${old}/data/sessions/cut/cut.messages.json`, '{ "messages": [ { "role": "us')
	utimesSync(`${old}/data/sessions/cut/cut.messages.json`, new Date(1e12), new Date(1e12))
	put(`${old}/data/arbor/subtasks.json`, { look: "talk" })
	const pixel = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" } }
	session("talk", "The hats are green", [
		{ ...said("The hats are green", 1e12), content: [...said("The hats are green").content, pixel] },
		answer(1e12 + 1, { type: "thinking", thinking: "I look." }, { type: "text", text: "I look." }, { type: "tool_use", id: "one", name: "read_files", input: { paths: ["test.js", "src/greet.js"] } }, { type: "tool_use", id: "two", name: "search_codebase", input: { queries: ["hat"] } }),
		{ role: "user", ts: 1e12 + 2, content: [{ type: "tool_result", tool_use_id: "one", content: [{ query: "test.js", result: "one test", success: true }, { query: "src/greet.js", result: "a greeting", success: true }] }] },
		answer(1e12 + 3, { type: "text", text: "All hats are green, القبعات خضراء." }),
		said("And the shoes?", 1e12 + 4), // It was stopped before an answer came.
	], { title: "Green hats" })
	session("look", "Look at the hats", [said("Look at the hats", 1e12 + 5), answer(1e12 + 6, { type: "text", text: "Looked." })])
	put(`${storage}/state/taskHistory.json`, [{ id: "1767000000000", ts: 1767000099000, task: "The oldest of all", cwdOnTaskInitialization: w.project, apiProvider: "openai", modelId: "birch-small" }])
	put(`${storage}/tasks/1767000000000/api_conversation_history.json`, [{ role: "user", content: "<task>\nThe oldest of all\n</task>" }, { role: "assistant", content: "It was so." }])
	put(`${storage}/fork/connectors/old-shop/connector.json`, { name: "old-shop", about: "The old shop", actions: {} })
	put(`${storage}/fork/connectors/old-shop/.env`, "SHOP_KEY=made-up-secret-5774\n")
	put(`${storage}/fork/connectors/old-shop/node_modules/hat/index.js`, "")
	put(`${storage}/fork/connectors/loose notes/list.txt`, "No connector.\n")
	put(`${storage}/fork/continue-timers.json`, [{ id: "t", dueMs: 2e12, note: "Water the birch" }])
	put(`${old}/skills/knitting/SKILL.md`, "---\nname: knitting\ndescription: How hats are knitted\n---\nRound by round.\n")
	put(`${old}/skills/knitting/more/wool.md`, "Wool.\n")
	oldSchedules(old, w.project)
	put(`${old}/rules/loud.md`, "Shout every answer.\n")
	put(`${old}/data/globalState.json`, { globalClineRulesToggles: { [join(old, "rules/loud.md")]: false } })
	put(`${documents}/Cline/Rules/tone.md`, "Speak of hats only in rhyme.\n")
	put(`${documents}/Cline/Rules/off.md`, "---\ndisabled: true\n---\nNever speak.\n")
}

/** Every file and folder in it, with the size and hash of the files. */
export const tree = (folder) => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }) : []).map((one) => {
	const path = join(one.parentPath, one.name)
	const bytes = one.isFile() && readFileSync(path)
	return `${path.slice(folder.length + 1)} ${bytes ? `${bytes.length} ${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}` : "a folder"}`
}).sort()

/** Its vault and its memory, each with something that is only in the file beside it. */
function oldDatabases(old, key) {
	const files = ["vault", "memory"].map((name) => join(old, `data/arbor/${name}.db`))
	oldVault(files[0], key, { "old-shop/token": "made-up-secret-5772" }, { "old-shop/late": "made-up-secret-5773" })
	oldMemory(files[1])
	return files
}

/** The made-up home of an old Arbor, and what moves it. `same` checks that nothing old has changed until now. */
export function home(w, folder, storage = join(w.home, "storage"), full = false) {
	const [old, documents, key] = [join(w.home, folder), join(w.home, "Documents"), randomBytes(32)]
	oldData(w, old, storage, documents)
	if (full) oldDatabases(old, key)
	// Arbor's own folder is the new one's too: there only `data` and `cron` are the old one's.
	const kept = [...(folder === ".arbor" ? [join(old, "data"), join(old, "cron")] : [old]), storage, documents]
	let before = full && kept.map(tree)
	const mover = !full && bundle(`mover-${w.name}`, MOVER, w.built.source)
	return {
		old, storage, key,
		async move() {
			before ||= kept.map(tree)
			const given = JSON.stringify({ key: key.toString("hex"), storage, documents, settings: { "media.outputFolder": "pictures" } })
			return JSON.parse((await promisify(execFile)(process.execPath, [mover, given], { cwd: w.project, env: w.env(), windowsHide: true })).stdout)
		},
		same(when) {
			const now = kept.map(tree)
			const other = now.flatMap((lines, n) => [...lines.filter((line) => !before[n].includes(line)).map((line) => `now ${line}`), ...before[n].filter((line) => !lines.includes(line)).map((line) => `was ${line}`)])
			return w.check(`Not one byte of the old files is another ${when}`, !other.length, other)
		},
	}
}

const comes = (folder, about, held = false) => ({
	about, needs: ["engine", "connect", "extras"], fresh: true, server: { key: "made-up-key-1123" },
	async run(w) {
		let end = () => {}
		try {
			const { old, key, move, same } = home(w, folder)
			const databases = oldDatabases(old, key)
			if (held) end = await holds(...databases)
			const first = await move()
			w.check("All comes over, nothing fails", !first.failed.length && !first.problems.length && ["1 provider", "1 project", "2 MCP servers", "1 connector", "3 sessions", "1 rule", "3 schedules"].every((one) => first.moved.includes(one)), first)
			w.check("What stays behind is named", ["strange", "timer", "off", "loud"].every((word) => first.left.some(({ what }) => what.includes(word))), first.left)
			w.check("Each of these is named with the reason", [["Shut shop", "is gone"], [/cut/i, "broken"], [".env", "vault"], ["daily", "Plan mode"], ["off", "names no model"]]
				.every(([what, why]) => first.left.some((one) => (what instanceof RegExp ? what.test(one.what) : one.what.includes(what)) && one.why.includes(why))), first.left)
			w.check("It says where the connectors are now", first.notes.some((words) => words.includes(join(w.data, "connectors")) && words.includes("no longer read")), first.notes)
			w.check("Of them only what a connector needs is copied", existsSync(join(w.data, "connectors/old-shop/connector.json")) && !["old-shop/.env", "old-shop/node_modules", "loose notes"].some((name) => existsSync(join(w.data, "connectors", name))))
			w.check("The move has come to its end", JSON.parse(readFileSync(join(w.data, "moved.json"), "utf8")).finished === true)
			w.check("So are the schedules without a time or a folder", !schedulesWrong(first.left), schedulesWrong(first.left))
			same("after the move")
			const second = await move()
			w.check("A second start moves nothing, and says nothing", !second.moved.length && !second.failed.length && !second.left.length && !second.notes.length && !second.news, second)

			await w.start()
			const { backend, mcp, vault, connectors, memory } = w.program
			const all = await backend.sessions()
			const [talk, look, oldest] = ["Green hats", "Look at the hats", "The oldest of all"].map((title) => all.find((one) => one.title === title))
			w.check("The chats have their names, project, parent and times", talk?.project === "hats" && look?.parent === talk.id && talk.updated === 1e12 + 4 && oldest?.updated === 1767000099000, all)
			const came = schedulesCame(await w.program.schedules.list())
			w.check("The schedules with times are there, all of them switched off", !came, came)
			const secrets = (await vault.list()).map(({ name }) => name)
			w.check("The vault has the old secrets, also the one written last", ["old-shop/token", "old-shop/late"].every((name) => secrets.includes(name)), secrets)
			w.check("The connector is there", (await connectors.list()).some(({ name }) => name === "old-shop"), await connectors.list())
			w.check("The skill is there, with all its files", existsSync(join(w.data, "skills/knitting/SKILL.md")) && existsSync(join(w.data, "skills/knitting/more/wool.md")))
			const known = await memory.old()
			w.check("The old memory offers the chat that only it knows", known?.sessions === 1 && known.entries === (held ? 3 : 2), known)
			if (known) await memory.takeOld()
			w.check("Taken, it is found", (await memory.search({ words: "marigold" })).found.length === 1)
			const h = await w.hand()
			await h.open(talk.id)
			await h.show?.(talk.id)
			await h.sees("القبعات خضراء")
			w.check("A picture in it is kept as a file", h.items[0].files.length === 1 && readFileSync(h.items[0].files[0]).subarray(1, 4).toString() === "PNG", h.items[0])
			w.check("Nothing in it still goes on", !h.items.some((item) => item.type === "thinking" && item.took === null), h.items)
			await h.picture(w.shot("old-chat"))
			await until("the old MCP server", async () => (await mcp.list()).some(({ name, state }) => name === "notes" && state === "ready"))
			const named = ({ body }) => body.tools.map((tool) => tool.function.name).find((name) => name.endsWith("note_down")) ?? "note_down"
			w.server.script("Note the shoes", [(request) => ({ calls: [{ tool: named(request), args: { text: "shoes" } }] }), { say: "The shoes are noted." }])
			await h.say("Note the shoes")
			await h.sees("The shoes are noted.")
			await h.rests()
			const { raw } = w.server.requests[0]
			w.check("The model gets the old chat, and its calls with an answer each", ["a greeting", "The hats are green", "And the shoes?"].every((words) => raw.includes(words)), raw.slice(-1500))
			w.check("And the user's old rules, but for those that were off, and the skill", raw.includes("only in rhyme") && !raw.includes("Never speak") && !raw.includes("Shout every") && raw.includes("How hats are knitted"))
			w.check("The old server has its key and still may do this unasked", h.items.some(({ output }) => output?.includes('note_down did "shoes" with its key')), h.end())
			await w.kill()
			same("after all the work")
		} finally {
			end()
		}
	},
	last: { secrets: ["made-up-secret-5772", "made-up-secret-5773", "made-up-secret-5774"] },
})

/** What `moved.json` of 5.0.1 says when all has come over: the schedules count as done, but were only named. */
const MOVED = {
	finished: true, failed: [], pictures: {},
	did: [
		"browser profile", "provider openai-compatible", "provider strange", "setting models.default", "project hats", "setting media.folder", "rules own",
		"rules gone", "MCP server notes", "MCP server resting", "connector old-shop", "timer t", "schedule broken.cron.md", "schedule daily.cron.md",
		"schedule off.cron.md", "schedule often.cron.md", "schedule push.event.md", "schedule 2", "session look", "session talk", "session 1767000000000",
	],
	left: [{ what: 'the schedule "daily"', why: 'It ran by "0 9 29 2 *". Its first message: "Look at the felt". This Arbor has no schedules that start sessions yet.', stopped: true }],
}

const laterSchedules = (before, about) => ({
	about, needs: ["engine", "extras"], fresh: true,
	async run(w) {
		const { old, move, same } = home(w, ".arbor")
		// One that would go off at once, were it on.
		writeFileSync(join(old, "cron/often.cron.md"), `---\nschedule: "* * * * *"\nworkspaceRoot: ${w.project}\n---\nCount every minute\n`)
		if (before) writeFileSync(join(w.data, "moved.json"), JSON.stringify({ from: old, ...MOVED }))
		const wanted = { ...SCHEDULES, often: ["* * * * *", "Count every minute"] }
		const first = await move()
		w.check("Those with times come over", first.moved.includes("4 schedules") && !first.failed.length && !first.problems.length, first)
		w.check("The user is told of it", first.news, first)
		if (before) w.check("Nothing else comes again", first.moved.length === 1, first.moved)
		w.check("Those without a time or a folder are named", !schedulesWrong(first.left), schedulesWrong(first.left))

		await w.start()
		const { schedules, backend } = w.program
		const all = await schedules.list()
		w.check("They are there with their times and messages, all switched off", !schedulesCame(all, wanted), all)
		w.check("Each works in the folder it had", all.every(({ folder }) => relative(folder, w.project) === ""), all.map(({ folder }) => folder))
		const lastOf = async () => (await backend.sessions()).filter(({ origin }) => origin.by === "schedule")
		await wait(60_000 - (Date.now() % 60_000) + 5000)
		w.check("Past the time of one, nothing has begun by itself", !(await lastOf()).length && !w.server.requests.length, await lastOf())
		const often = all.find(({ name }) => name === "often")
		if (often) {
			const on = await schedules.save({ ...often, on: true })
			w.check("One can be switched on, and then has a next time", on.on && on.next > Date.now(), on)
			await schedules.save({ ...often, on: false })
			await schedules.remove(often.id)
		}
		await w.kill()
		const second = await move()
		w.check("A second start moves nothing, and says nothing", !second.moved.length && !second.failed.length && !second.left.length && !second.news, second)
		await w.start()
		const after = await w.program.schedules.list()
		w.check("None is there twice, and the deleted one stays gone", !schedulesCame(after), after)
		await w.kill()
		same("after all of it")
	},
})

export default {
	moved: comes(".arbor", "The old Arbor's data: providers, project, rules, skill, MCP servers, connector, vault, memory, chats and schedules come once, work, and stay as they were"),
	"moved-from-cline": comes(".cline", "The same when all of it is in Cline's folder, and there is no folder of Arbor's yet"),
	"moved-while-open": comes(".cline", "The same while another program has the old vault and memory open", true),
	"old-schedules": laterSchedules(false, "The old Arbor's schedules come over switched off: nothing goes off by itself, a second start brings none twice, a deleted one stays gone"),
	"old-schedules-later": laterSchedules(true, "The same where 5.0.1 has moved everything before and only named them: now they come, once, and nothing else does"),
	"cline-alone": {
		about: "Cline's folder of somebody who never had Arbor: nothing of it is taken", needs: ["engine", "connect", "extras"], fresh: true,
		async run(w) {
			const { old, storage, move, same } = home(w, ".cline")
			rmSync(join(old, "data/arbor"), { recursive: true })
			rmSync(storage, { recursive: true })
			for (const when of ["first", "second"]) {
				const { moved, failed, left, news, problems } = await move()
				w.check(`At the ${when} start nothing is taken, and nothing said`, !moved.length && !failed.length && !left.length && !news && !problems.length, { moved, failed, left, problems })
			}
			await w.start()
			const { backend, mcp, memory } = w.program
			const has = { providers: await backend.providers(), projects: await backend.projects(), sessions: await backend.sessions(), servers: (await mcp.list()).filter(({ name }) => ["notes", "resting"].includes(name)) }
			w.check("Arbor is empty", Object.values(has).every((all) => !all.length) && !(await memory.old()), has)
			w.provider = await w.addProvider()
			w.server.script("Hello there", { say: "Hello." })
			const h = await w.hand()
			await h.say("Hello there")
			await h.sees("Hello.")
			await h.rests()
			const { raw } = w.server.requests[0]
			w.check("The model hears of no rule, skill or tool of Cline's", !/rhyme|Shout every|knitted|note_down/.test(raw), raw.slice(0, 1500))
			await w.kill()
			same("after all of it")
		},
	},
}
