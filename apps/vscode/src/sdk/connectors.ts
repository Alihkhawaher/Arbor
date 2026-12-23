/**
 * Arbor's connectors, the index.
 *
 * A connector is a folder of small actions the model can call through a few fixed tools (connectors-tools.ts),
 * however many connectors there are. Each one is a subfolder of a connectors folder:
 *
 *   <folder>/<name>/connector.json   title, summary, rules, default kind, per-action kinds
 *   <folder>/<name>/actions.mjs      the actions: name, description, input (JSON schema), kind, guide, guard,
 *                                    run(args, ctx)
 *   <folder>/<name>/GUIDE.md         how to use it
 *   <folder>/<name>/tests/*.test.mjs node:test tests
 *
 * Connectors are found by scanning the folders: there is no list to edit. Two roots are scanned, the ones bundled
 * with Arbor (read-only) and the user's folder; a user's connector replaces a bundled one of the same name.
 *
 * What a connector must have is its spec (connectors/BUILD.md); `specGaps` says what one lacks of it.
 *
 * The index keeps each connector's actions with their kind. Before every tool call the folders are checked again (a
 * fingerprint of each connector's files), and a connector whose files changed is read again, so one the model has
 * just written or changed is usable in the same turn. A watcher reads changes in the background as they happen, so
 * that check usually finds the work done. Reading a connector's actions runs its module in a child process
 * (connectors-runner.ts): one that fails to load, or hangs, gets an error of its own and the others go on.
 */

import { createHash } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"

export type ConnectorKind = "read" | "write" | "destructive"

export const CONNECTOR_KINDS: readonly ConnectorKind[] = ["read", "write", "destructive"]

export interface ConnectorManifest {
	title?: string
	summary?: string
	/** The kind of an action that neither says one nor has a telling name. */
	default?: ConnectorKind
	/** Kinds that override what the actions say. */
	kinds?: Record<string, ConnectorKind>
	/** What holds for every action of the connector: the model gets these before its first use. */
	rules?: string[]
}

/** How to use an action, for the model: it travels with the action, so it can't be missed. */
export interface ActionGuide {
	/** When to pick it, and when another. */
	when?: string
	/** What comes back. */
	returns?: string
	/** Its limits and traps; for one that changes something, what to check before and how to undo it. */
	watch?: string
	/** Arguments of a call that works. */
	example?: Record<string, unknown>
}

/** An action that must have run before a guarded one, in the same session and without an error. */
export interface GuardStep {
	/** An action of this connector, or `connector.action` of another. */
	action: string
	/** The arguments that must be the same in both calls, so the step was for the same thing. */
	same?: string[]
	/** How long the step counts. Without it: for the whole session. */
	minutes?: number
}

/** What holds a dangerous action back (connectors-guards.ts): it is blocked, waits for other steps, or has a check. */
export interface ActionGuard {
	/** The danger, for the model and the user. */
	why: string
	blocked?: boolean
	after?: GuardStep[]
	/** It has a function that looks whether the action may run now (runner.mjs calls it). */
	check?: boolean
}

/** An action as the connector's module describes it. */
export interface DescribedAction {
	name: string
	description: string
	input: Record<string, unknown>
	kind?: ConnectorKind
	guide?: ActionGuide
	guard?: ActionGuard
	timeoutSeconds?: number
	/** Why it can't be called (a bad name, no run function). */
	problem?: string
}

export interface ConnectorAction extends DescribedAction {
	kind: ConnectorKind
}

export interface ConnectorEntry {
	name: string
	folder: string
	builtin: boolean
	title: string
	summary: string
	rules: string[]
	actions: ConnectorAction[]
	/** What it lacks of the spec. It can still be used; its tests don't pass. */
	gaps: string[]
	/** Why the connector can't be used; its actions are then empty. */
	error?: string
	fingerprint: string
	indexedAt: number
}

export interface ConnectorRoot {
	folder: string
	builtin: boolean
}

/** Reads the actions of one connector module, in a process of its own. */
export interface ConnectorDescriber {
	describe(file: string, timeoutMs: number): Promise<DescribedAction[]>
}

export const MANIFEST_FILE = "connector.json"
export const ACTIONS_FILE = "actions.mjs"
export const GUIDE_FILE = "GUIDE.md"
export const TESTS_FOLDER = "tests"
export const CONNECTOR_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const DESCRIBE_TIMEOUT_MS = 20_000
/** Folders never read for a fingerprint. */
const SKIPPED = new Set(["node_modules", ".git"])

// ---- Kinds ----

// Words in an action's name that tell what it does. Anything unclear is a write.
const DESTRUCTIVE_WORDS = new Set([
	"delete",
	"remove",
	"destroy",
	"drop",
	"purge",
	"wipe",
	"erase",
	"revoke",
	"cancel",
	"void",
	"kill",
	"terminate",
	"uninstall",
	"truncate",
	"unsubscribe",
	"ban",
	"block",
	"trash",
	"clear",
	"overwrite",
])
const WRITE_WORDS = new Set([
	"create",
	"add",
	"insert",
	"new",
	"update",
	"edit",
	"set",
	"put",
	"patch",
	"post",
	"send",
	"reply",
	"forward",
	"write",
	"save",
	"upload",
	"move",
	"rename",
	"copy",
	"archive",
	"start",
	"stop",
	"restart",
	"run",
	"exec",
	"execute",
	"trigger",
	"enable",
	"disable",
	"install",
	"deploy",
	"publish",
	"approve",
	"assign",
	"share",
	"sync",
	"import",
	"apply",
	"mark",
	"open",
	"close",
	"login",
	"logout",
	"book",
	"pay",
	"order",
	"buy",
	"schedule",
	"invite",
	"merge",
	"push",
	"commit",
	"submit",
	"register",
	"subscribe",
	"reset",
	"rotate",
	"grant",
	"notify",
	"call",
	"play",
	"print",
	"download",
])
const READ_WORDS = new Set([
	"get",
	"list",
	"read",
	"search",
	"find",
	"fetch",
	"lookup",
	"look",
	"show",
	"view",
	"describe",
	"check",
	"status",
	"query",
	"count",
	"inspect",
	"preview",
	"ping",
	"resolve",
	"info",
	"stats",
	"history",
	"health",
	"validate",
	"verify",
	"compare",
	"diff",
	"calculate",
	"calc",
	"compute",
	"parse",
	"format",
	"time",
	"now",
	"whois",
	"summary",
	"summarize",
	"report",
	"measure",
	"convert",
	"translate",
])

const RANK: Record<ConnectorKind, number> = { read: 0, write: 1, destructive: 2 }

function stricter(a: ConnectorKind, b: ConnectorKind): ConnectorKind {
	return RANK[a] >= RANK[b] ? a : b
}

export function isConnectorKind(value: unknown): value is ConnectorKind {
	return typeof value === "string" && (CONNECTOR_KINDS as readonly string[]).includes(value)
}

/** What the words of an action's name say it does, if they say anything. */
export function kindFromName(name: string): ConnectorKind | undefined {
	const words = name
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean)
	if (words.some((w) => DESTRUCTIVE_WORDS.has(w))) {
		return "destructive"
	}
	if (words.some((w) => WRITE_WORDS.has(w))) {
		return "write"
	}
	if (words.some((w) => READ_WORDS.has(w))) {
		return "read"
	}
	return undefined
}

/**
 * An action's kind: what `kinds` in connector.json says; otherwise the stricter of what the action says and what
 * its name says (a `delete_` action that calls itself read is destructive); then the connector's default; then write.
 */
export function classifyAction(manifest: ConnectorManifest, action: Pick<DescribedAction, "name" | "kind">): ConnectorKind {
	const fixed = manifest.kinds?.[action.name]
	if (isConnectorKind(fixed)) {
		return fixed
	}
	const said = isConnectorKind(action.kind) ? action.kind : undefined
	const named = kindFromName(action.name)
	if (said && named) {
		return stricter(said, named)
	}
	return said ?? named ?? (isConnectorKind(manifest.default) ? manifest.default : "write")
}

// ---- Arguments ----

/** Checks args against the top level of an action's schema: an object, required names, types and enums. */
export function checkArgs(schema: Record<string, unknown>, args: unknown): string | undefined {
	if (args === undefined || args === null) {
		args = {}
	}
	if (typeof args !== "object" || Array.isArray(args)) {
		return "args must be an object"
	}
	const values = args as Record<string, unknown>
	const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>
	const required = Array.isArray(schema.required) ? (schema.required as string[]) : []
	const missing = required.filter((name) => values[name] === undefined || values[name] === null)
	if (missing.length) {
		return `missing: ${missing.join(", ")}`
	}
	for (const [name, value] of Object.entries(values)) {
		const spec = properties[name]
		if (!spec) {
			if (schema.additionalProperties === false) {
				return `unknown argument: ${name}`
			}
			continue
		}
		const type = spec.type
		const ok =
			typeof type !== "string" ||
			(type === "string" && typeof value === "string") ||
			(type === "number" && typeof value === "number") ||
			(type === "integer" && Number.isInteger(value)) ||
			(type === "boolean" && typeof value === "boolean") ||
			(type === "array" && Array.isArray(value)) ||
			(type === "object" && typeof value === "object" && value !== null && !Array.isArray(value)) ||
			(type === "null" && value === null)
		if (!ok) {
			return `${name} must be ${type}`
		}
		if (Array.isArray(spec.enum) && !spec.enum.includes(value)) {
			return `${name} must be one of ${spec.enum.map((v) => JSON.stringify(v)).join(", ")}`
		}
	}
	return undefined
}

// ---- Folders ----

/** Every file of a connector, but not of its packages. */
function filesOf(folder: string): string[] {
	const files: string[] = []
	const walk = (dir: string, depth: number) => {
		let names: fs.Dirent[]
		try {
			names = fs.readdirSync(dir, { withFileTypes: true })
		} catch {
			return
		}
		for (const entry of names) {
			const full = path.join(dir, entry.name)
			if (entry.isDirectory()) {
				if (!SKIPPED.has(entry.name) && depth < 6) {
					walk(full, depth + 1)
				}
			} else {
				files.push(full)
			}
		}
	}
	walk(folder, 0)
	return files.sort()
}

/** A fingerprint of every file of a connector: a change to any of them reads the connector again. */
export function fingerprintFolder(folder: string): string {
	const parts: string[] = []
	for (const file of filesOf(folder)) {
		try {
			const stat = fs.statSync(file)
			parts.push(`${path.relative(folder, file)}:${stat.mtimeMs}:${stat.size}`)
		} catch {
			// gone meanwhile
		}
	}
	return parts.join("|")
}

/** A hash of what decides how a connector runs: all its files but its tests and texts (.md). */
export function hashCode(folder: string): string {
	const hash = createHash("sha256")
	for (const file of filesOf(folder)) {
		const name = path.relative(folder, file)
		if (!name.endsWith(".md") && name.split(path.sep)[0] !== TESTS_FOLDER) {
			hash.update(`${name}\0`)
			try {
				hash.update(fs.readFileSync(file))
			} catch {
				// One that can't be read now differs from one that can.
				hash.update("unreadable")
			}
			hash.update("\0")
		}
	}
	return hash.digest("hex")
}

/** The connector folders under each root; a later root's connector replaces an earlier one of the same name. */
export function discoverConnectors(roots: ConnectorRoot[]): Map<string, { folder: string; builtin: boolean }> {
	const found = new Map<string, { folder: string; builtin: boolean }>()
	for (const root of roots) {
		let names: fs.Dirent[]
		try {
			names = fs.readdirSync(root.folder, { withFileTypes: true })
		} catch {
			continue
		}
		for (const entry of names) {
			if (!entry.isDirectory() || entry.name.startsWith("_") || entry.name.startsWith(".")) {
				continue
			}
			const folder = path.join(root.folder, entry.name)
			if (fs.existsSync(path.join(folder, MANIFEST_FILE)) || fs.existsSync(path.join(folder, ACTIONS_FILE))) {
				found.set(entry.name, { folder, builtin: root.builtin })
			}
		}
	}
	return found
}

function readManifest(folder: string): ConnectorManifest {
	const file = path.join(folder, MANIFEST_FILE)
	if (!fs.existsSync(file)) {
		return {}
	}
	const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`${MANIFEST_FILE} must hold an object`)
	}
	const manifest = parsed as ConnectorManifest
	if (manifest.default !== undefined && !isConnectorKind(manifest.default)) {
		throw new Error(`"default" in ${MANIFEST_FILE} must be read, write or destructive`)
	}
	for (const [action, kind] of Object.entries(manifest.kinds ?? {})) {
		if (!isConnectorKind(kind)) {
			throw new Error(`"kinds.${action}" in ${MANIFEST_FILE} must be read, write or destructive`)
		}
	}
	if (
		manifest.rules !== undefined &&
		!(Array.isArray(manifest.rules) && manifest.rules.every((rule) => typeof rule === "string"))
	) {
		throw new Error(`"rules" in ${MANIFEST_FILE} must be a list of texts`)
	}
	return manifest
}

// ---- The spec ----

/** A connector's test files, relative to its folder. */
export function testFiles(folder: string): string[] {
	try {
		return fs
			.readdirSync(path.join(folder, TESTS_FOLDER))
			.filter((file) => /\.test\.m?js$/.test(file))
			.map((file) => path.join(TESTS_FOLDER, file))
	} catch {
		return []
	}
}

export function readGuide(folder: string): string {
	try {
		return fs.readFileSync(path.join(folder, GUIDE_FILE), "utf8").trim()
	} catch {
		return ""
	}
}

/** What a connector lacks of the spec in connectors/BUILD.md, by the numbers there. */
export function specGaps(folder: string, manifest: ConnectorManifest, actions: DescribedAction[]): string[] {
	const gaps: string[] = []
	if (!manifest.title?.trim() || !manifest.summary?.trim()) {
		gaps.push(`S1 ${MANIFEST_FILE}: a title and a summary`)
	}
	if (!readGuide(folder)) {
		gaps.push(`S2 ${GUIDE_FILE}: how to use the connector`)
	}
	const tests = testFiles(folder)
		.map((file) => fs.readFileSync(path.join(folder, file), "utf8"))
		.join("\n")
	for (const action of actions) {
		const lacks = (rule: string, what: string) => gaps.push(`${rule} ${action.name}: ${what}`)
		// It may not have a description or an input then.
		if (action.problem) {
			lacks("Can't be called,", action.problem)
			continue
		}
		if (action.description.length < 20) {
			lacks("S3", "a description that says what it does")
		}
		const kind = manifest.kinds?.[action.name] ?? action.kind
		if (!kind) {
			lacks("S4", "its kind")
		}
		const properties = (action.input.properties ?? {}) as Record<string, { description?: unknown } | undefined>
		const bare = Object.keys(properties).filter((name) => !properties[name]?.description)
		if (bare.length) {
			lacks("S5", `a description of ${bare.join(", ")}`)
		}
		const { when, returns, watch, example } = action.guide ?? {}
		const missing = [
			!when && "guide.when",
			!returns && "guide.returns",
			!example && "guide.example",
			!watch && classifyAction(manifest, action) !== "read" && "guide.watch",
		].filter(Boolean)
		if (missing.length) {
			lacks("S6", missing.join(", "))
		}
		const wrong = example && checkArgs(action.input, example)
		if (wrong) {
			lacks("S6", `guide.example doesn't fit its input: ${wrong}`)
		}
		if (!tests.includes(action.name)) {
			lacks("S7", `a test in ${TESTS_FOLDER}/`)
		}
		if (!action.guard && classifyAction(manifest, action) === "destructive") {
			lacks("S8", "a guard: blocked, the steps that must come first, or a check, and why")
		}
		if (action.guard?.check && !/\bguard\b/.test(tests)) {
			lacks("S8", "a test of its guard's check: one call it lets run, one it refuses")
		}
		for (const step of action.guard?.after ?? []) {
			// An action of another connector shows only when it is called.
			const target = actions.find((other) => other.name === step.action)
			if (!step.action.includes(".") && (!target || target === action)) {
				lacks("S8", `guard.after names ${step.action}, which isn't another action here`)
			}
			const unknown = (step.same ?? []).filter(
				(arg) => !(arg in properties) || (target && !(arg in ((target.input?.properties ?? {}) as object))),
			)
			if (unknown.length) {
				lacks("S8", `guard.after says the same ${unknown.join(", ")}, which both actions must have in input`)
			}
		}
	}
	return gaps
}

// ---- The index ----

export interface ConnectorIndexOptions {
	/** The roots to scan, bundled first; asked again on every check, as the setting may change. */
	roots: () => ConnectorRoot[]
	describer: ConnectorDescriber
	describeTimeoutMs?: number
}

export class ConnectorIndex {
	private readonly entries = new Map<string, ConnectorEntry>()
	private chain: Promise<unknown> = Promise.resolve()
	private watchers: fs.FSWatcher[] = []
	private watchedFolders = ""
	private settleTimer: ReturnType<typeof setTimeout> | undefined

	constructor(private readonly options: ConnectorIndexOptions) {}

	/** The index as it is now, after reading again every connector whose files changed. */
	refresh(): Promise<ConnectorEntry[]> {
		const next = this.chain.then(() => this.check())
		this.chain = next.catch(() => undefined)
		return next
	}

	/** The index as last read, without checking the folders. */
	current(): ConnectorEntry[] {
		return [...this.entries.values()].sort((a, b) => a.name.localeCompare(b.name))
	}

	get(name: string): ConnectorEntry | undefined {
		return this.entries.get(name)
	}

	/**
	 * Watches the user's folders: a change reads the index again in the background, so the check before the next
	 * call finds the work done. Called again when the folders may have changed; a folder made later is watched then.
	 */
	watch(): void {
		const folders = this.options
			.roots()
			.filter((root) => !root.builtin && fs.existsSync(root.folder))
			.map((root) => root.folder)
		const key = folders.join("|")
		if (key === this.watchedFolders) {
			return
		}
		this.unwatch()
		this.watchedFolders = key
		for (const folder of folders) {
			try {
				const watcher = fs.watch(folder, { recursive: true }, () => this.changed())
				watcher.on("error", () => {
					// A watched folder that goes away: the check before each call still sees every change.
					this.unwatch()
				})
				this.watchers.push(watcher)
			} catch {
				// No watching here (some file systems): the check before each call still sees every change.
			}
		}
	}

	isWatching(): boolean {
		return this.watchers.length > 0
	}

	unwatch(): void {
		for (const watcher of this.watchers) {
			watcher.close()
		}
		this.watchers = []
		this.watchedFolders = ""
		if (this.settleTimer) {
			clearTimeout(this.settleTimer)
			this.settleTimer = undefined
		}
	}

	private changed(): void {
		// An editor writes a file in several steps: read once they settle.
		if (this.settleTimer) {
			clearTimeout(this.settleTimer)
		}
		this.settleTimer = setTimeout(() => {
			this.settleTimer = undefined
			void this.refresh().catch(() => undefined)
		}, 250)
	}

	private async check(): Promise<ConnectorEntry[]> {
		const found = discoverConnectors(this.options.roots())
		for (const name of [...this.entries.keys()]) {
			if (!found.has(name)) {
				this.entries.delete(name)
			}
		}
		await Promise.all(
			[...found].map(async ([name, where]) => {
				const fingerprint = fingerprintFolder(where.folder)
				const known = this.entries.get(name)
				if (known && known.folder === where.folder && known.fingerprint === fingerprint) {
					return
				}
				this.entries.set(name, await this.read(name, where.folder, where.builtin, fingerprint))
			}),
		)
		return this.current()
	}

	private async read(name: string, folder: string, builtin: boolean, fingerprint: string): Promise<ConnectorEntry> {
		const entry: ConnectorEntry = {
			name,
			folder,
			builtin,
			title: name,
			summary: "",
			rules: [],
			actions: [],
			gaps: [],
			fingerprint,
			indexedAt: Date.now(),
		}
		try {
			if (!CONNECTOR_NAME.test(name)) {
				throw new Error("A connector's folder name must be lower-case letters, digits and -, e.g. weather-api")
			}
			const manifest = readManifest(folder)
			entry.title = typeof manifest.title === "string" && manifest.title.trim() ? manifest.title.trim() : name
			entry.summary = typeof manifest.summary === "string" ? manifest.summary.trim() : ""
			entry.rules = (manifest.rules ?? []).map((rule) => rule.trim()).filter(Boolean)
			const file = path.join(folder, ACTIONS_FILE)
			if (!fs.existsSync(file)) {
				throw new Error(`${ACTIONS_FILE} is missing`)
			}
			const described = await this.options.describer.describe(file, this.options.describeTimeoutMs ?? DESCRIBE_TIMEOUT_MS)
			const seen = new Set<string>()
			for (const action of described) {
				const problem = action.problem ?? (seen.has(action.name) ? "two actions have this name" : undefined)
				seen.add(action.name)
				entry.actions.push({ ...action, problem, kind: classifyAction(manifest, action) })
			}
			if (entry.actions.length === 0) {
				throw new Error(`${ACTIONS_FILE} has no actions`)
			}
			entry.gaps = specGaps(folder, manifest, described)
		} catch (error) {
			entry.actions = []
			entry.error = error instanceof Error ? error.message : String(error)
		}
		return entry
	}
}
