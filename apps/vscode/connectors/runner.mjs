// Runs one connector module for Arbor, in a child process of its own (sdk/connectors-runner.ts starts it).
// Each call gets a fresh process, so a connector that was just changed is read again, and one that hangs or crashes
// takes nothing else down. The parent sends one request over IPC and kills the process when it ends or times out.
//
//   {op: "describe", file}                         -> {type: "described", actions: [...]}
//   {op: "run", file, action, args, connector, dataDir} -> {type: "result", value} | {type: "error", message}
//
// While an action runs it may send {type: "log", text} and ask the parent for a secret:
// {type: "secret", id, op: "get" | "set", name, value?} -> {type: "secret-reply", id, value?, error?}.
import * as fs from "node:fs"
import * as path from "node:path"
import { pathToFileURL } from "node:url"

const NAME = /^[a-z][a-z0-9_]{0,63}$/
const KINDS = new Set(["read", "write", "destructive"])

const send = (message) =>
	new Promise((resolve) => {
		if (!process.send) return resolve()
		process.send(message, () => resolve())
	})

const text = (parts) =>
	parts
		.map((part) => {
			if (typeof part === "string") return part
			if (part instanceof Error) return part.message
			try {
				return JSON.stringify(part)
			} catch {
				return String(part)
			}
		})
		.join(" ")
		.slice(0, 4000)

// A connector's prints go to its log, never to the result.
for (const method of ["log", "info", "warn", "error", "debug"]) {
	console[method] = (...parts) => void send({ type: "log", text: text(parts) })
}

async function loadActions(file) {
	const mod = await import(pathToFileURL(file).href)
	const list = mod.actions ?? mod.default?.actions ?? mod.default
	if (!Array.isArray(list)) {
		throw new Error("actions.mjs must export `actions`, an array of {name, description, input, kind, run}")
	}
	return list
}

/** An action's guide as plain data: its texts, and the example arguments. */
function guideOf(action) {
	const { guide } = action
	if (!guide || typeof guide !== "object") return undefined
	const line = (value) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 4000) : undefined)
	const example = guide.example && typeof guide.example === "object" && !Array.isArray(guide.example)
	return {
		when: line(guide.when),
		returns: line(guide.returns),
		watch: line(guide.watch),
		example: example ? guide.example : undefined,
	}
}

function describe(actions) {
	const out = []
	for (const action of actions) {
		const problems = []
		if (!action || typeof action !== "object") {
			out.push({ name: String(action), problem: "not an object" })
			continue
		}
		if (typeof action.name !== "string" || !NAME.test(action.name)) problems.push("name must be lower_snake_case")
		if (typeof action.run !== "function") problems.push("run(args, ctx) is missing")
		if (action.kind !== undefined && !KINDS.has(action.kind)) problems.push("kind must be read, write or destructive")
		out.push({
			name: String(action.name),
			description: typeof action.description === "string" ? action.description.trim() : "",
			input: action.input && typeof action.input === "object" ? action.input : { type: "object", properties: {} },
			kind: KINDS.has(action.kind) ? action.kind : undefined,
			guide: guideOf(action),
			timeoutSeconds: Number.isFinite(action.timeoutSeconds) ? action.timeoutSeconds : undefined,
			problem: problems.length ? problems.join("; ") : undefined,
		})
	}
	return out
}

let nextSecret = 0
const waiting = new Map()
process.on("message", (message) => {
	if (message?.type === "secret-reply" && waiting.has(message.id)) {
		const { resolve, reject } = waiting.get(message.id)
		waiting.delete(message.id)
		if (message.error) reject(new Error(message.error))
		else resolve(message.value)
	} else if (message?.op) {
		void handle(message)
	}
})

function askParent(op, name, value) {
	const id = ++nextSecret
	return new Promise((resolve, reject) => {
		waiting.set(id, { resolve, reject })
		void send({ type: "secret", id, op, name: String(name), value })
	})
}

function settingsStore(dataDir) {
	const file = path.join(dataDir, "settings.json")
	const readAll = () => {
		try {
			return JSON.parse(fs.readFileSync(file, "utf8"))
		} catch {
			return {}
		}
	}
	return {
		get: (key, fallback) => {
			const all = readAll()
			return key in all ? all[key] : fallback
		},
		set: (key, value) => {
			const all = readAll()
			if (value === undefined) delete all[key]
			else all[key] = value
			fs.mkdirSync(dataDir, { recursive: true })
			fs.writeFileSync(file, `${JSON.stringify(all, null, "\t")}\n`)
		},
		all: () => readAll(),
	}
}

function context(request) {
	fs.mkdirSync(request.dataDir, { recursive: true })
	return {
		connector: request.connector,
		dataDir: request.dataDir,
		settings: settingsStore(request.dataDir),
		secrets: {
			get: (name, prompt) => askParent("get", name, prompt === undefined ? undefined : String(prompt)),
			set: (name, value) => askParent("set", name, String(value)),
		},
		fetch: (url, init) => fetch(url, init),
		log: (...parts) => void send({ type: "log", text: text(parts) }),
	}
}

async function handle(request) {
	try {
		const actions = await loadActions(request.file)
		if (request.op === "describe") {
			await send({ type: "described", actions: describe(actions) })
		} else if (request.op === "run") {
			const action = actions.find((a) => a?.name === request.action)
			if (!action || typeof action.run !== "function") throw new Error(`No action named ${request.action}`)
			const value = await action.run(request.args ?? {}, context(request))
			let safe
			try {
				safe = value === undefined ? null : JSON.parse(JSON.stringify(value))
			} catch {
				safe = String(value)
			}
			await send({ type: "result", value: safe })
		} else {
			throw new Error(`Unknown request ${request.op}`)
		}
	} catch (error) {
		await send({
			type: "error",
			message: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
			stack:
				error instanceof Error
					? String(error.stack ?? "")
							.split("\n")
							.slice(1, 6)
							.join("\n")
					: undefined,
		})
	}
	process.exit(0)
}

void send({ type: "ready" })
