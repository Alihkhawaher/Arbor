/**
 * Fork: Arbor's connectors, the index.
 *
 * A connector is a folder of small actions the model can call through a few fixed tools (fork-connectors-tools.ts),
 * however many connectors there are. Each one is a subfolder of a connectors folder:
 *
 *   <folder>/<name>/connector.json   title, summary, default kind, per-action kinds
 *   <folder>/<name>/actions.mjs      the actions: name, description, input (JSON schema), kind, run(args, ctx)
 *   <folder>/<name>/GUIDE.md         how to use it
 *   <folder>/<name>/tests/*.test.mjs node:test tests
 *
 * Connectors are found by scanning the folders: there is no list to edit. Two roots are scanned, the ones bundled
 * with Arbor (read-only) and the user's folder; a user's connector replaces a bundled one of the same name.
 *
 * The index keeps each connector's actions with their kind. Before every tool call the folders are checked again (a
 * fingerprint of each connector's files), and a connector whose files changed is read again, so one the model has
 * just written or changed is usable in the same turn. A watcher reads changes in the background as they happen, so
 * that check usually finds the work done. Reading a connector's actions runs its module in a child process
 * (fork-connectors-runner.ts): one that fails to load, or hangs, gets an error of its own and the others go on.
 */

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
}

/** An action as the connector's module describes it. */
export interface DescribedAction {
	name: string
	description: string
	input: Record<string, unknown>
	kind?: ConnectorKind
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
	actions: ConnectorAction[]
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

/** A fingerprint of every file of a connector: a change to any of them reads the connector again. */
export function fingerprintFolder(folder: string): string {
	const parts: string[] = []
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
				try {
					const stat = fs.statSync(full)
					parts.push(`${path.relative(folder, full)}:${stat.mtimeMs}:${stat.size}`)
				} catch {
					// gone meanwhile
				}
			}
		}
	}
	walk(folder, 0)
	return parts.sort().join("|")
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
	return manifest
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
			actions: [],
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
		} catch (error) {
			entry.actions = []
			entry.error = error instanceof Error ? error.message : String(error)
		}
		return entry
	}
}
