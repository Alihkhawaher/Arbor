// Runs one connector module for Arbor, in a child process of its own (sdk/connectors-runner.ts starts it).
// Each call gets a fresh process, so a connector that was just changed is read again, and one that hangs or crashes
// takes nothing else down. The parent sends one request over IPC and kills the process when it ends or times out.
//
//   {op: "describe", file}                         -> {type: "described", actions: [...]}
//   {op: "run", file, action, args, connector, dataDir} -> {type: "result", value} | {type: "error", message}
//                                                           | {type: "refused", message}: its guard's check says no
//   {op: "check", ...the same}                   -> only the guard's check: result or refused
//
// While an action runs it may send {type: "log", text} and ask the parent for a secret:
// {type: "secret", id, op: "get" | "set", name, value?} -> {type: "secret-reply", id, value?, error?}.
import { createHash } from "node:crypto"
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

/** The short forms written out: a reason alone blocks, a function alone is the check. */
function fullGuard({ guard }) {
	if (typeof guard === "string") return { why: guard, blocked: true }
	if (typeof guard === "function") return { why: "Its own check has to pass first.", check: guard }
	return guard
}

/** Why the guard's check refuses this call. Only `true` lets it run: nothing, false or an error doesn't. */
async function refusal(action, args, ctx) {
	const guard = fullGuard(action)
	if (!guard?.check) return undefined
	try {
		const answer = await guard.check(structuredClone(args), ctx)
		if (answer === true) return undefined
		return typeof answer === "string" && answer.trim() ? answer.trim().slice(0, 4000) : guard.why
	} catch (error) {
		return `The check failed: ${error instanceof Error ? error.message : String(error)}`
	}
}

/** An action's guard as plain data. One that isn't right is a problem: the action then can't be called at all. */
function guardOf(action) {
	const wrong = (what) => ({ problem: `its guard is wrong: ${what}` })
	if (action.guard === undefined) return {}
	const guard = fullGuard(action)
	if (!guard || typeof guard !== "object") return wrong("it must be a reason, a function or {why, blocked, after, check}")
	// A misspelled word must not leave the action with less of a guard than was meant.
	const other = (object, known) => Object.keys(object).find((key) => !known.includes(key))
	const unknown = other(guard, ["why", "blocked", "after", "check"])
	if (unknown) return wrong(`it has no "${unknown}", only why, blocked, after and check`)
	if (guard.check !== undefined && typeof guard.check !== "function") return wrong("check must be a function")
	if (typeof guard.why !== "string" || !guard.why.trim()) return wrong("why (the reason) is missing")
	if (guard.blocked !== undefined && typeof guard.blocked !== "boolean") return wrong("blocked must be true or false")
	const after = guard.after ?? []
	if (!Array.isArray(after)) return wrong("after must be a list of {action, same, minutes}")
	for (const step of after) {
		if (typeof step?.action !== "string" || !step.action) return wrong("each step in after needs an action")
		const extra = other(step, ["action", "same", "minutes"])
		if (extra) return wrong(`a step has no "${extra}", only action, same and minutes`)
		if (step.same !== undefined && !(Array.isArray(step.same) && step.same.every((arg) => typeof arg === "string")))
			return wrong("same must be a list of argument names")
		if (step.minutes !== undefined && !(step.minutes > 0)) return wrong("minutes must be a number above 0")
	}
	if (!guard.blocked && !after.length && !guard.check) return wrong("it needs blocked: true, steps in after, or a check")
	const steps = after.map(({ action, same, minutes }) => ({ action, same, minutes }))
	return {
		guard: {
			why: guard.why.trim().slice(0, 4000),
			blocked: guard.blocked || undefined,
			after: steps.length ? steps : undefined,
			// Its source stands for the function: Arbor sees by it that the check was changed.
			check: guard.check && createHash("sha256").update(String(guard.check)).digest("hex").slice(0, 16),
		},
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
		const { guard, problem: guardProblem } = guardOf(action)
		if (guardProblem) problems.push(guardProblem)
		out.push({
			name: String(action.name),
			description: typeof action.description === "string" ? action.description.trim() : "",
			input: action.input && typeof action.input === "object" ? action.input : { type: "object", properties: {} },
			kind: KINDS.has(action.kind) ? action.kind : undefined,
			guide: guideOf(action),
			guard,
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
		} else if (request.op === "run" || request.op === "check") {
			const action = actions.find((a) => a?.name === request.action)
			if (!action || typeof action.run !== "function") throw new Error(`No action named ${request.action}`)
			const args = request.args ?? {}
			const ctx = context(request)
			const refused = await refusal(action, args, ctx)
			if (refused) {
				await send({ type: "refused", message: refused })
				process.exit(0)
			}
			const value = request.op === "check" ? null : await action.run(args, ctx)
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
