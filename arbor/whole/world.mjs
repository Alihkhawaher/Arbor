/** One scenario's world: a made-up home, project and model server, the built program in it, and a connection to it as a page has one. */

import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { createInterface } from "node:readline"
import { Hand, PageHand } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { startServer } from "./server.mjs"

const ROOT = resolve(import.meta.dirname, "../..")
/** Ignored by git: everything of a run is in here. */
export const OUT = join(ROOT, ".tools/whole")
/** The process ids of every Arbor that was started. */
export const started = []
const PARTS = ["models", "engine", "tools", "connect", "extras"]

/** Builds what is tried. `parts`: which of them there are. */
export async function build(source, bare) {
	const bun = (cwd, ...args) => execFileSync("bun", args, { cwd, stdio: ["ignore", "ignore", "inherit"], windowsHide: true })
	const parts = PARTS.filter((part) => existsSync(join(source, part, "index.ts")))
	bun(ROOT, "build", join(source, "api/index.ts"), "--target=node", `--outfile=${join(OUT, "api.mjs")}`)
	const api = await import(`file://${join(OUT, "api.mjs")}`)
	if (!bare) {
		bun(source, "run", "build")
		return { api, parts, command: [join(source, "dist/arbor.mjs"), "web", "--no-open"] }
	}
	const from = (part) => JSON.stringify(join(source, part).replaceAll("\\", "/"))
	const entry = `${parts.map((part) => `import * as ${part}Part from ${from(part)}`).join("\n")}\nimport { serve } from ${from("api")}
const parts: any = { ${parts.map((part) => `${part}: ${part}Part`).join(", ")} }\nconst files = (part: string) => ${from("")} + "/" + part + "/files"\n${JOIN}`
	writeFileSync(join(OUT, "bare.ts"), entry)
	bun(ROOT, "build", join(OUT, "bare.ts"), "--target=node", `--outfile=${join(OUT, "bare.mjs")}`)
	return { api, parts, command: [join(OUT, "bare.mjs")] }
}

/** The parts put together without `src/cli`, for one page at the other end of the standard input and output. */
const JOIN = `import { createInterface } from "node:readline"
import { homedir } from "node:os"
import { join } from "node:path"
const data = join(homedir(), ".arbor")
const kept = new Map()
const connect = parts.connect ? await parts.connect.openConnect({ data, files: files("connect"), openLink: async () => {}, old: null }) : { secrets: {
	get: async (name) => kept.get(name) ?? null, names: async () => [...kept.keys()], set: async (name, value) => void (value === null ? kept.delete(name) : kept.set(name, value)) } }
const tools = parts.tools ? await parts.tools.openTools({ data, files: files("tools") }) : { checkpoints: { make: async () => null, restore: async () => {}, undo: async () => {}, forget: async () => {} } }
const extras = parts.extras ? await parts.extras.openExtras(data) : {}
const sources = [tools, connect, extras].flatMap(({ source }: any) => source ?? [])
const engine = await parts.engine.openEngine({ data, models: parts.models.models(), secrets: connect.secrets, checkpoints: tools.checkpoints, sources })
const port: any = { send: (message) => process.stdout.write(JSON.stringify(message) + "\\n") }
serve({ ...engine, ...tools, ...connect, ...extras } as any, port)
createInterface({ input: process.stdin }).on("line", (line) => port.receive(JSON.parse(line))).on("close", async () => (await engine.close(), process.exit()))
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

export class World {
	checks = []
	times = []
	hands = []
	events = []

	constructor(name, built, { edge, server = {}, folder = join(OUT, "run", name) } = {}) {
		Object.assign(this, { name, built, edge, serverOptions: server, folder })
		this.home = join(folder, "home")
		this.data = join(this.home, ".arbor")
		this.project = join(folder, "project")
	}

	async make({ provider = true, start = true } = {}) {
		rmSync(this.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
		for (const folder of ["AppData/Roaming", "AppData/Local/Temp"]) mkdirSync(join(this.home, folder), { recursive: true })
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

	env() {
		const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ARBOR|CLINE|ANTHROPIC|OPENAI|CLAUDE|OPENROUTER|GEMINI|GOOGLE|AWS|VSCODE|ELECTRON)_?/i.test(name)))
		const roaming = { APPDATA: join(this.home, "AppData/Roaming"), LOCALAPPDATA: join(this.home, "AppData/Local") }
		const temp = join(this.home, "AppData/Local/Temp")
		return { ...own, HOME: this.home, USERPROFILE: this.home, ...roaming, TEMP: temp, TMP: temp, TMPDIR: temp, NO_COLOR: "1" }
	}

	/** Starts the program and connects to it. */
	async start(more = {}) {
		const { command, api } = this.built
		const begun = Date.now()
		const child = spawn(process.execPath, command, { cwd: this.project, env: { ...this.env(), ...more }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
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
	async takeFromBin(file) {
		const path = join(this.project, file)
		const script = `$bin = (New-Object -ComObject Shell.Application).NameSpace(10); $n = 0
			foreach ($one in @($bin.Items())) { if ((Join-Path $one.ExtendedProperty('System.Recycle.DeletedFrom') $one.Name) -eq '${path}') { Remove-Item -LiteralPath $one.Path -Force; $n++ } }; $n`
		return Number(execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8", windowsHide: true }))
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
		for (const hand of this.hands) this.check("The page complained about nothing", !hand.page?.complaints.length, hand.page?.complaints.join("\n"))
		this.check("A chat had no gap", this.hands.every((hand) => hand.gaps <= gaps), this.hands.map((hand) => hand.gaps))
	}
}

export { until, wait }
