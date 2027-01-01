/** One scenario's world: a made-up home, project and model server, the built program in it, and a connection to it as a page has one. */

import { execFileSync, spawn } from "node:child_process"
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { delimiter, dirname, join, parse, resolve, sep } from "node:path"
import { createInterface } from "node:readline"
import { Hand, PageHand } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { startServer } from "./server.mjs"

const ROOT = resolve(import.meta.dirname, "../..")
/** Ignored by git: everything of a run is in here. */
export const OUT = join(ROOT, ".tools/whole")
/** Somebody puts this file into a VM that is thrown away after the try-out. No script makes it. */
export const VM_SIGN = "C:\\arbor-test-vm.txt"
/** Whether the real home may be used: in Windows' sandbox, or in a VM with both signs. */
export const nobodysHome = (user, asked, sign) => user === "WDAGUtilityAccount" || (asked === true && sign === true)
/**
 * Arbor starts programs that it finds by these: its own installed Windows app, and the Claude Code and the Codex that the makers' apps brought along. On a computer that
 * somebody uses these have their real vault and their real accounts. So everything that starts Arbor or VS Code goes through here: it gives the environment back, and
 * throws unless each of them, however it is written, is in the folder of the try-outs.
 */
export function withoutTheirApps(env) {
	for (const which of ["LOCALAPPDATA", "APPDATA", "USERPROFILE"]) {
		const all = Object.entries(env).filter(([name]) => name.toUpperCase() === which)
		const wrong = all.find(([, place]) => !place || !(resolve(place) + sep).toLowerCase().startsWith((OUT + sep).toLowerCase()))
		if (wrong || !all.length) throw new Error(`${which} is ${wrong?.[1] || "nothing"}, not a made-up folder: a try-out there could start a program that is installed, with the user's real vault or account.`)
	}
	return env
}
const PLANS = ["claude", "codex"].flatMap((name) => [name, `${name}.exe`, `${name}.cmd`]).concat("node_modules/@anthropic-ai", "node_modules/@openai")
/** These folders of a PATH without those that have a Claude Code or a Codex. */
export const withoutPlans = (path) => path.split(delimiter).filter((folder) => folder && !PLANS.some((name) => existsSync(join(folder, name)))).join(delimiter)
process.env.PATH = withoutPlans(process.env.PATH ?? "")
/** The process ids of every Arbor that was started. */
export const started = []
const PARTS = ["models", "engine", "tools", "connect", "extras"]

const bun = (cwd, ...args) => execFileSync("bun", args, { cwd, stdio: ["ignore", "ignore", "inherit"], windowsHide: true })

/** Builds a small program around parts of Arbor: `text` may import from "@/<part>". Answers with its file. */
export function bundle(name, text, source) {
	writeFileSync(join(OUT, `${name}.ts`), text.replaceAll("@/", `${source.replaceAll("\\", "/")}/`))
	bun(ROOT, "build", join(OUT, `${name}.ts`), "--target=node", `--outfile=${join(OUT, `${name}.mjs`)}`)
	return join(OUT, `${name}.mjs`)
}

/** Builds what is tried. `parts`: which of them there are. */
export async function build(source, bare) {
	const parts = PARTS.filter((part) => existsSync(join(source, part, "index.ts")))
	const api = await import(`file://${bundle("api", `export * from "@/api"`, source)}`)
	if (bare) return { bare, api, parts, source, command: [bundle("bare", BARE, source)] }
	bun(source, "run", "build")
	return { api, parts, source, command: [join(source, "dist/arbor.mjs"), "web", "--no-open"] }
}

/** The program without `src/cli`, for one page at the other end of the standard input and output. */
const BARE = `import { homedir } from "node:os"
import { createInterface } from "node:readline"
import { serve } from "@/api"
import { oldFolder, openArbor } from "@/program"
const folder = oldFolder()
const program = await openArbor({ data: homedir() + "/.arbor", old: folder ? { folder } : undefined, files: (part) => "@/" + part + "/files", openLink: async () => {} })
const port: any = { send: (message) => process.stdout.write(JSON.stringify(message) + "\\n") }
serve(program as any, port)
createInterface({ input: process.stdin }).on("line", (line) => port.receive(JSON.parse(line))).on("close", async () => (await program.close(), process.exit()))
process.stdout.write("ready\\n")
`

/** The project every scenario begins with. */
const PROJECT = {
	"package.json": `{ "name": "greeter", "private": true, "scripts": { "test": "node test.js" } }\n`,
	"src/greet.js": `exports.greet = (name) => "Hello, " + name\n`,
	"src/names.js": `exports.names = ["Nora", "Omar"]\n`,
	"test.js": `const { greet } = require("./src/greet")\nconsole.log(greet("Nora") === "Hello, Nora" ? "1 test passed" : "1 test FAILED: " + greet("Nora"))\n`,
	"AGENTS.md": "Words in this project are British English.\n",
	".gitignore": "private/\n",
	"private/notes.txt": "Kept nowhere else.\n",
}

/** Where the thing beside this record of the recycle bin was. Null: it is none, or not whole. */
function placeIn(record) {
	const version = record.length >= 28 ? record.readBigUInt64LE(0) : 0n
	// 2 tells how many letters the path has, its end among them; 1, of older Windows, has always room for 260.
	const [from, letters] = version === 2n ? [28, record.readUInt32LE(24)] : version === 1n ? [24, 260] : [0, 0]
	if (!letters || record.length < from + 2 * letters) return null
	const text = record.toString("utf16le", from, from + 2 * letters), end = text.indexOf("\0")
	return end > 0 && /^[a-z]:\\/i.test(text) ? text.slice(0, end) : null
}
/** The user's recycle bin on this path's drive. */
function binOf(path) {
	const user = /"(S-1-[\d-]+)"\s*$/.exec(execFileSync(join(process.env.SystemRoot ?? "C:/Windows", "System32/whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8", timeout: 60_000, windowsHide: true }))?.[1]
	if (!user) throw new Error("Windows doesn't say whose recycle bin it is.")
	return join(parse(path).root, "$Recycle.Bin", user)
}
/**
 * Takes this one file out of the bin for good, with its record, and answers with how often it was there. It goes by the whole path in the records,
 * as Explorer's names depend on its settings. The bin is the user's: all else in it stays, and so does what can't be read. `bin`: for tests.
 */
export function takeFromBin(path, bin = binOf(resolve(path))) {
	const same = (one) => one !== null && resolve(one).toLowerCase() === resolve(path).toLowerCase()
	let taken = 0
	for (const name of existsSync(bin) ? readdirSync(bin).filter((one) => one.startsWith("$I")) : []) {
		const record = join(bin, name), thing = join(bin, `$R${name.slice(2)}`)
		try {
			if (!same(placeIn(readFileSync(record)))) continue
		} catch {
			continue
		}
		if (!lstatSync(thing, { throwIfNoEntry: false })?.isFile()) continue
		rmSync(thing)
		rmSync(record)
		taken++
	}
	return taken
}

export class World {
	checks = []
	times = []
	hands = []
	events = []

	constructor(name, built, { edge, server = {}, folder = join(OUT, built.bare ? "bare" : "run", name) } = {}) {
		Object.assign(this, { name, built, edge, serverOptions: server, folder })
		this.home = join(folder, "home")
		this.data = join(this.home, ".arbor")
		this.project = join(folder, "project")
	}

	async make({ provider = true, start = true } = {}) {
		rmSync(this.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
		for (const folder of ["AppData/Roaming", "AppData/Local/Temp"]) mkdirSync(join(this.home, folder), { recursive: true })
		// Arbor comes with a web search, a real service, and asks it for its tools at the first start. Nothing here may reach one.
		mkdirSync(join(this.data, "connect"), { recursive: true })
		writeFileSync(join(this.data, "connect/mcp.json"), '{ "mcpServers": {} }')
		writeFileSync(join(this.data, "connect/mcp-kept.json"), '{ "/brought": ["exa", "firecrawl"] }')
		for (const [file, text] of Object.entries(PROJECT)) this.write(file, text)
		this.git("init", "-q", "-b", "main")
		this.git("add", ".")
		this.git("-c", "user.name=Made Up", "-c", "user.email=made-up@example.invalid", "commit", "-qm", "The greeter")
		this.server = await startServer(this.serverOptions)
		if (start) await this.start()
		if (start && provider) this.provider = await this.addProvider()
		return this
	}

	git(...args) {
		return execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd: this.project, encoding: "utf8", windowsHide: true })
	}
	write(file, text) {
		const path = join(this.project, file)
		mkdirSync(dirname(path), { recursive: true })
		writeFileSync(path, text)
	}
	read(file) {
		return existsSync(join(this.project, file)) ? readFileSync(join(this.project, file), "utf8") : null
	}

	/** The home lies in this repository, and would have none around it on a user's computer: git doesn't look above it. */
	env() {
		const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ARBOR|CLINE|ANTHROPIC|OPENAI|CLAUDE|CODEX|OPENROUTER|GEMINI|GOOGLE|AWS|VSCODE|ELECTRON)_?/i.test(name)))
		const roaming = { APPDATA: join(this.home, "AppData/Roaming"), LOCALAPPDATA: join(this.home, "AppData/Local") }
		const temp = join(this.home, "AppData/Local/Temp")
		return withoutTheirApps({ ...own, HOME: this.home, USERPROFILE: this.home, ...roaming, TEMP: temp, TMP: temp, TMPDIR: temp, NO_COLOR: "1", GIT_CEILING_DIRECTORIES: this.home })
	}

	/** Starts the program and connects to it. */
	async start(more = {}) {
		const { command, api } = this.built
		const begun = Date.now()
		const child = spawn(process.execPath, command, { cwd: this.project, env: withoutTheirApps({ ...this.env(), ...more }), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
		this.child = child
		started.push(child.pid)
		this.said = ""
		child.stderr.on("data", (text) => (this.said += text))
		const lines = createInterface({ input: child.stdout })
		const first = await new Promise((done, fail) => {
			lines.once("line", done)
			child.once("exit", (code) => fail(new Error(`The program ended with ${code}: ${this.said.slice(0, 2000)}`)))
		})
		this.address = /http:\/\/\S+/.exec(first)?.[0] ?? null
		const wire = this.address ? await this.wire() : { send: (message) => void child.stdin.write(`${JSON.stringify(message)}\n`), receive() {} }
		if (!this.address) lines.on("line", (line) => wire.receive(JSON.parse(line)))
		this.connection = api.connect(wire)
		this.program = this.connection.program
		this.program.listen((event) => {
			if (event.type !== "chat") this.events.push(event)
			for (const hand of this.hands) hand.hear(event)
		})
		this.startTime = Date.now() - begun
	}

	/** The connection a page of a browser would have: with a tab of its own, and from the page's own address. */
	async wire() {
		const { origin } = new URL(this.address)
		const tab = new URL((await fetch(this.address, { redirect: "manual" })).headers.get("location"), origin)
		const socket = new WebSocket(`${origin.replace("http", "ws")}/channel${tab.search}`, { headers: { origin } })
		const port = { send: (message) => socket.send(JSON.stringify(message)), receive() {} }
		socket.onmessage = ({ data }) => port.receive(JSON.parse(data))
		socket.onclose = () => this.connection.lost()
		await new Promise((done, fail) => Object.assign(socket, { onopen: done, onerror: ({ message }) => fail(new Error(`The program takes no connection: ${message}`)) }))
		return port
	}

	/** Ends it at once, as when the power goes: Windows has no gentle way from outside. */
	async kill() {
		const { child } = this
		if (!child || child.exitCode !== null || child.signalCode) return
		const gone = new Promise((done) => child.once("exit", done))
		child.kill("SIGKILL")
		await gone
		this.connection.lost()
	}

	async restart() {
		await this.kill()
		await this.start()
		for (const hand of this.hands) await hand.again()
	}

	async end() {
		await this.kill()
		await this.server?.close()
		for (const hand of this.hands) await hand.close()
	}

	/** A provider that leads to the made-up server, as the settings screen would save it. */
	async addProvider({ name = "Made up", format, key = "" } = {}) {
		const { backend } = this.program
		const known = (await backend.knownProviders()).find(({ id }) => id === "custom")
		const choice = known.fields.find((field) => field.key === "format")?.choices.find((one) => format?.test(one))
		const address = format?.test("Anthropic") ? this.server.origin : this.server.url
		const usual = Object.fromEntries(known.fields.filter(({ secret }) => !secret).map((field) => [field.key, field.default]))
		const provider = { id: "", name, known: "custom", values: { ...usual, url: address, ...(choice && { format: choice }) }, secrets: [] }
		const saved = await backend.saveProvider(provider, key ? { key } : {})
		const model = { provider: saved.id, model: this.server.models[0] }
		if (!this.provider) await backend.set("models.default", `${saved.id}/${model.model}`)
		return { ...saved, model }
	}

	/** A user at a page of its own when there are pages, else one who uses the program without. */
	async hand() {
		const hand = this.edge && this.address ? new PageHand(this) : new Hand(this)
		this.hands.push(hand)
		await hand.ready?.()
		return hand
	}

	/** One line of the report. The scenario goes on when it isn't so. */
	check(what, ok, detail = "") {
		this.checks.push({ what, ok: !!ok, detail: ok ? "" : String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600) })
		return !!ok
	}

	/** The same, for something that comes about. */
	comes(what, test, most) {
		return until(what, test, most).then((value) => (this.check(what, true), value), (error) => (this.check(what, false, error.message), null))
	}

	time(what, value, most) {
		this.times.push({ what, value, most })
	}

	shot(what) {
		return join(OUT, "pictures", `${this.name}-${what}.png`)
	}

	/** Takes what this scenario deleted out of the user's recycle bin again; answers with how much there was. */
	takeFromBin(file) {
		return takeFromBin(join(this.project, file))
	}

	/** What is wrong with the list of MCP servers, if anything: each has to be one of ours, or an address that leads nowhere. */
	realServer(file = join(this.data, "connect/mcp.json")) {
		if (!existsSync(file)) return `There is no ${file}.`
		return /https?:\/\/(?!(127\.0\.0\.1|localhost|example\.invalid)[:/])[^"]*/.exec(readFileSync(file, "utf8"))?.[0] ?? null
	}

	/** What holds for every scenario. A chat made shorter begins anew. */
	last({ complaints = 0, secrets = [], gaps = 0 } = {}) {
		const { server } = this
		const breaks = server.requests.filter(({ summary }) => summary).length
		if (server.requests.length) {
			this.check("Each request begins with the whole of the one before", server.breaks.length <= breaks, server.breaks.join("\n"))
			this.check("The server had nothing to complain about", server.complaints.length <= complaints, server.complaints.join("\n"))
		}
		for (const secret of secrets) {
			this.check("The secret is in no request", !server.requests.some(({ raw }) => raw.includes(secret)))
			const files = readdirSync(this.data, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
			const open = files.filter((file) => { try { return readFileSync(file).includes(secret) } catch { return false } })
			this.check("The secret is in no file of Arbor's", !open.length, open.join(", "))
		}
		this.check("No MCP server is a real one", !this.realServer(), this.realServer())
		for (const hand of this.hands) this.check("The page complained about nothing", !hand.page?.complaints.length, hand.page?.complaints.join("\n"))
		this.check("A chat had no gap", this.hands.every((hand) => hand.gaps <= gaps), this.hands.map((hand) => hand.gaps))
	}
}

export { until, wait }
