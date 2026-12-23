/**
 * The connectors' tools. The model sees these seven whatever the number of connectors (connectors.ts):
 *
 *   connectors_find(query)                what is there: connectors and actions that match
 *   connectors_guide(name)                a connector's GUIDE.md, rules and actions; "build": the spec of a connector;
 *                                         "rules": the user's rules for every connector
 *   connectors_describe(name, action)     one action's description, kind, guide and arguments
 *   connectors_read(name, action, args)   runs an action that only looks
 *   connectors_act(name, action, args)    runs an action that changes something
 *   connectors_status()                   the folders, each connector, its errors, the log
 *   connectors_test(name)                 runs a connector's tests, and checks it against the spec
 *
 * Read versus act is the permission line (sdk-tool-policies.ts): reads follow the "read files" auto-approve switch,
 * acts and tests the "execute commands" one. A destructive action always asks the user first, here in the tool, as
 * the approval switches can't see which action a call is for.
 *
 * How to use an action is kept with it, and comes to the model by itself, as a rule in a file somewhere can be missed:
 * the user's rules for every connector are in connectors_find's description; the first change through a connector in a
 * session gives its guide back instead of running, unless that was read; the first look through one brings its traps
 * with the result; a call that fails brings the action's guide.
 *
 * A dangerous action can have a guard (connectors-guards.ts): it is blocked, waits until other steps are done in the
 * session, or has a check of its own. The model is asked to put one on what is dangerous; taking one away needs the user's yes.
 *
 * It evolves itself: when a task needs something no connector does, the model adds an action to a connector with its
 * file tools, and the next call already sees it. Every read, act and test is logged to a file a day, with the names
 * of the arguments, never their values.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { type AgentTool, type AgentToolContext, createTool } from "@cline/shared"
import {
	ACTIONS_FILE,
	type ConnectorAction,
	type ConnectorEntry,
	type ConnectorIndex,
	checkArgs,
	GUIDE_FILE,
	readGuide,
	TESTS_FOLDER,
	testFiles,
} from "./connectors"
import { ConnectorGuards, guardText, ONLY_THE_USER } from "./connectors-guards"
import { type ConnectorRunner, type ConnectorSecrets, secretsFor } from "./connectors-runner"

export const CONNECTOR_TOOL_NAMES = {
	find: "connectors_find",
	guide: "connectors_guide",
	describe: "connectors_describe",
	read: "connectors_read",
	act: "connectors_act",
	status: "connectors_status",
	test: "connectors_test",
} as const

/** The user's own rules for every connector, in their connectors folder. */
export const RULES_FILE = "RULES.md"

/** The option the user picks to let a destructive action run. */
export const RUN_IT = "Run it"
export const DONT_RUN = "Don't run it"
/** The options for a guard that was taken away or loosened. */
export const LOOSEN_IT = "Allow the change"
export const KEEP_IT = "Keep the protection"

export interface ConnectorToolsDeps {
	index: ConnectorIndex
	runner: ConnectorRunner
	secrets: ConnectorSecrets
	/** The user's connectors folder, where new connectors go. */
	userFolder: () => string
	/** The connectors bundled with Arbor (read-only). */
	builtinFolder: string
	/** A connector's own data folder, outside the connectors folder. */
	dataFolder: (connector: string) => string
	/** Where the per-day call logs go. */
	logFolder: () => string
	/** Where Arbor keeps the protections of the actions it has seen (connectors-guards.ts). */
	guardsFile: () => string
	/** The time limit of an action that doesn't set its own. */
	timeoutMs: () => number
	/** How to build a connector (connectors/BUILD.md). */
	buildGuide: () => string
	/** Asks the user; the answer is the text of the option picked (or typed). */
	ask: (question: string, options: string[], context: AgentToolContext) => Promise<string>
	now?: () => Date
}

const MAX_RESULT_CHARS = 40_000
/** Of the user's rules, what stands in a tool's description: that is sent with every request. */
const MAX_RULES_CHARS = 2_000
const MAX_ACTION_TIMEOUT_MS = 10 * 60_000
const TEST_TIMEOUT_MS = 3 * 60_000
/** The tools' own limit: an action's time, plus a user typing a secret or answering a confirm. */
const TOOL_TIMEOUT_MS = 30 * 60_000

// ---- The log ----

export interface ConnectorLogLine {
	at: string
	tool: string
	connector?: string
	action?: string
	arg_names?: string[]
	outcome?: string
	ms?: number
	log?: string
}

function day(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0")
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function logFileFor(folder: string, date: Date): string {
	return path.join(folder, `${day(date)}.jsonl`)
}

function writeLog(deps: ConnectorToolsDeps, line: Omit<ConnectorLogLine, "at">): void {
	const now = deps.now?.() ?? new Date()
	try {
		const folder = deps.logFolder()
		fs.mkdirSync(folder, { recursive: true })
		fs.appendFileSync(logFileFor(folder, now), `${JSON.stringify({ at: now.toISOString(), ...line })}\n`)
	} catch {
		// A log that can't be written never stops a call.
	}
}

// ---- Text ----

function firstSentence(text: string, limit = 160): string {
	const line = text.replace(/\s+/g, " ").trim()
	const stop = line.search(/[.!?](\s|$)/)
	const cut = stop >= 0 && stop < limit ? line.slice(0, stop + 1) : line
	return cut.length <= limit ? cut : `${cut.slice(0, limit - 1)}…`
}

function show(value: unknown): string {
	const text = typeof value === "string" ? value : JSON.stringify(value, null, 2)
	if (text === undefined) {
		return "(no result)"
	}
	return text.length <= MAX_RESULT_CHARS
		? text
		: `${text.slice(0, MAX_RESULT_CHARS)}\n… (cut: the result was ${text.length} characters; ask the action for less)`
}

function words(text: string): string[] {
	return text
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((w) => w.length > 1)
}

const NO_CONNECTOR = `If no connector does what the task needs, build it: ${CONNECTOR_TOOL_NAMES.guide} with name "build".`

/** The rules of a connector, and what an action's own guide says. */
function howToUse(entry: ConnectorEntry, action: ConnectorAction): string {
	const { when, returns, watch, example } = action.guide ?? {}
	return [
		action.guard && `Guard: ${guardText(entry.name, action.guard)}`,
		entry.rules.length ? `Rules of ${entry.name}:\n${entry.rules.map((rule) => `- ${rule}`).join("\n")}` : undefined,
		when && `When: ${when}`,
		returns && `Returns: ${returns}`,
		watch && `Watch: ${watch}`,
		example && `Example args: ${JSON.stringify(example)}`,
	]
		.filter(Boolean)
		.join("\n")
}

function gapLines(entry: ConnectorEntry): string[] {
	return entry.gaps.length
		? [
				`Lacks of the spec (${CONNECTOR_TOOL_NAMES.guide} name "build")${entry.builtin ? "" : ", add it when you work on it"}:`,
				...entry.gaps.map((gap) => `- ${gap}`),
			]
		: []
}

// ---- The tools ----

export function createConnectorTools(deps: ConnectorToolsDeps): AgentTool[] {
	const rulesFile = () => path.join(deps.userFolder(), RULES_FILE)
	const userRules = (): string => {
		try {
			return fs.readFileSync(rulesFile(), "utf8").trim()
		} catch {
			return ""
		}
	}

	/** What a session has been given: a connector's whole guide, or what one action's says. */
	const given = new Set<string>()
	const keyOf = (context: AgentToolContext, entry: ConnectorEntry, action?: ConnectorAction) =>
		`${context.sessionId ?? context.agentId}|${entry.name}${action ? `.${action.name}` : ""}`
	const knowsHow = (context: AgentToolContext, entry: ConnectorEntry, action: ConnectorAction): boolean =>
		given.has(keyOf(context, entry)) || given.has(keyOf(context, entry, action))

	const guards = new ConnectorGuards(deps.guardsFile, deps.now)
	const sessionOf = (context: AgentToolContext) => context.sessionId ?? context.agentId ?? ""

	const refresh = async () => {
		deps.index.watch()
		const all = await deps.index.refresh()
		guards.remember(all)
		return all
	}

	const findConnector = async (name: string): Promise<ConnectorEntry> => {
		const all = await refresh()
		const entry = all.find((c) => c.name === name)
		if (!entry) {
			const names = all.map((c) => c.name).join(", ") || "(none yet)"
			throw new Error(`No connector named "${name}". Connectors: ${names}. ${NO_CONNECTOR}`)
		}
		return entry
	}

	const findAction = async (name: string, action: string): Promise<{ entry: ConnectorEntry; found: ConnectorAction }> => {
		const entry = await findConnector(name)
		if (entry.error) {
			throw new Error(`The connector "${name}" doesn't load: ${entry.error}\nFix it in ${entry.folder}.`)
		}
		const found = entry.actions.find((a) => a.name === action)
		if (!found) {
			throw new Error(
				`"${name}" has no action "${action}". Its actions: ${entry.actions.map((a) => a.name).join(", ")}. To add one, write it in ${path.join(entry.folder, ACTIONS_FILE)}.`,
			)
		}
		if (found.problem) {
			throw new Error(`The action "${name}.${action}" can't be called: ${found.problem}.`)
		}
		return { entry, found }
	}

	const runAction = async (
		tool: string,
		entry: ConnectorEntry,
		action: ConnectorAction,
		args: Record<string, unknown>,
		context: AgentToolContext,
	): Promise<string> => {
		const started = Date.now()
		const argNames = Object.keys(args).sort()
		const log = (outcome: string) =>
			writeLog(deps, {
				tool,
				connector: entry.name,
				action: action.name,
				arg_names: argNames,
				outcome,
				ms: Date.now() - started,
			})
		const wrong = checkArgs(action.input, args)
		if (wrong) {
			log("bad arguments")
			throw new Error(
				[
					`Wrong arguments for ${entry.name}.${action.name}: ${wrong}.`,
					`Arguments (JSON schema): ${JSON.stringify(action.input)}`,
					howToUse(entry, action),
				]
					.filter(Boolean)
					.join("\n"),
			)
		}
		const codeNow = () =>
			action.guard && !action.guard.blocked ? guards.codeOf(entry, action, deps.index.current()) : undefined
		const lost = guards.loosened(entry, action)
		if (lost) {
			const answer = await deps.ask(
				[
					`The protection of ${entry.name}.${action.name} was loosened. It was:`,
					lost,
					`Now: ${action.guard ? guardText(entry.name, action.guard) : "no guard"} [${action.kind}].`,
					"Allow this from now on?",
				].join("\n"),
				[LOOSEN_IT, KEEP_IT],
				context,
			)
			if (answer.trim() !== LOOSEN_IT) {
				log("guard kept")
				return `The user keeps the protection of ${entry.name}.${action.name}${answer.trim() && answer.trim() !== KEEP_IT ? `; they said: ${answer.trim()}` : ""}. Nothing was done. Put it back in ${path.join(entry.folder, ACTIONS_FILE)}:\n${lost}`
			}
			guards.accept(entry, action, codeNow())
		}
		const code = codeNow()
		const isCodeNew = code !== undefined && !guards.knowsCode(entry, action, code)
		const held = guards.held(sessionOf(context), entry, action, args)
		if (held) {
			log("held by its guard")
			throw new Error(held)
		}
		const timeoutMs = action.timeoutSeconds
			? Math.min(Math.max(1, action.timeoutSeconds) * 1000, MAX_ACTION_TIMEOUT_MS)
			: deps.timeoutMs()
		const run = async (checkOnly: boolean) => {
			const result = await deps.runner.run({
				file: path.join(entry.folder, ACTIONS_FILE),
				connector: entry.name,
				action: action.name,
				args,
				dataDir: deps.dataFolder(entry.name),
				cwd: entry.folder,
				timeoutMs,
				checkOnly,
				signal: context.signal,
				secrets: secretsFor(deps.secrets, { action: `${entry.name}.${action.name}`, sessionId: context.sessionId }),
				onLog: (text) =>
					writeLog(deps, { tool: "log", connector: entry.name, action: action.name, log: text.slice(0, 2000) }),
			})
			if (!result.ok && result.refused) {
				log("refused by its guard")
				throw new Error(
					`${entry.name}.${action.name} is held by the check of its guard: nothing was done.\nWhy: ${result.error}\nPut that right first, then call it again. ${ONLY_THE_USER}`,
				)
			}
			return result
		}
		if (action.kind === "destructive" || isCodeNew) {
			// The user is asked only for what would run; the check runs once more right before the action.
			if (action.guard?.check) {
				const checked = await run(true)
				if (!checked.ok) {
					log(checked.timedOut ? "timed out" : checked.stopped ? "stopped" : "error")
					throw new Error(`The check of ${entry.name}.${action.name} failed, so nothing was done: ${checked.error}`)
				}
			}
			const shown = JSON.stringify(args)
			const answer = await deps.ask(
				[
					`The connector "${entry.title}" wants to run ${action.name}, which ${action.kind === "destructive" ? "can't be undone" : "has a guard"}.`,
					firstSentence(action.description, 300),
					...(action.guard ? [`Its guard lets it run. The danger: ${action.guard.why}`] : []),
					...(isCodeNew
						? [
								`The connector's code changed since this was last let through, so its guard may hold less than before. The code: ${entry.folder}`,
							]
						: []),
					`Arguments: ${shown.length > 600 ? `${shown.slice(0, 600)}…` : shown}`,
				].join("\n"),
				[RUN_IT, DONT_RUN],
				context,
			)
			if (answer.trim() !== RUN_IT) {
				log("declined")
				return `The user did not let ${entry.name}.${action.name} run${answer.trim() && answer.trim() !== DONT_RUN ? `; they said: ${answer.trim()}` : ""}. Nothing was done.`
			}
		}
		if (isCodeNew) {
			guards.accept(entry, action, code)
		}
		if (codeNow() !== code) {
			log("code changed")
			throw new Error(`The code of ${entry.name} changed during this call, so nothing was done. Call it again.`)
		}
		const result = await run(false)
		if (!result.ok) {
			log(result.timedOut ? "timed out" : result.stopped ? "stopped" : "error")
			throw new Error(
				[
					`${entry.name}.${action.name} failed: ${result.error}`,
					howToUse(entry, action),
					entry.builtin
						? undefined
						: `When you know why and the guide doesn't say it, add it to the action's guide.watch in ${path.join(entry.folder, ACTIONS_FILE)}: the next session then knows. If it could do harm this way, give it a guard.`,
				]
					.filter(Boolean)
					.join("\n"),
			)
		}
		log("ok")
		guards.ran(sessionOf(context), entry, action, args)
		return show(result.value)
	}

	const nameAndAction = {
		name: { type: "string", description: "The connector's name, as connectors_find lists it." },
		action: { type: "string", description: "The action's name." },
	}
	const argsSchema = {
		type: "object",
		description: "The action's arguments, as connectors_describe lists them.",
	}

	const rules = userRules()
	const find = createTool<{ query?: string }, string>({
		name: CONNECTOR_TOOL_NAMES.find,
		description: [
			"Search Arbor's connectors: small actions that reach services, APIs, devices and calculations (anything added to them before). Matches connector names, summaries, and action names and descriptions; no query lists every connector.",
			'Look here before writing a script or calling an API by hand: reuse what is there. When nothing does what the task needs, build it in the same turn (connectors_guide name "build"): add an action to the connector that fits, or make a new one, with its guide and a test, then call it.',
			"A dangerous step (it deletes, overwrites, pays, sends to many, stops or changes something live) belongs in a connector, not in a command or a script: only there can it have a guard, which blocks it, holds it until other steps are done, or checks what must be true first, with the reason you give.",
			rules &&
				`The user's rules for every connector: ${rules.length > MAX_RULES_CHARS ? `${rules.slice(0, MAX_RULES_CHARS)}… (all of them: connectors_guide name "rules")` : rules}`,
		]
			.filter(Boolean)
			.join(" "),
		inputSchema: {
			type: "object",
			properties: { query: { type: "string", description: "A few words of what you need, e.g. 'weather forecast'." } },
		},
		execute: async ({ query }) => {
			const all = await refresh()
			const asked = words(query ?? "")
			if (!asked.length) {
				const lines = all.map(
					(c) =>
						`- ${c.name}${c.builtin ? " (bundled)" : ""}: ${c.error ? `ERROR ${firstSentence(c.error)}` : `${c.summary || c.title} [${c.actions.map((a) => a.name).join(", ")}]`}`,
				)
				return [`Connectors (${all.length}):`, ...(lines.length ? lines : ["(none yet)"]), "", NO_CONNECTOR].join("\n")
			}
			const scored: { score: number; line: string }[] = []
			for (const c of all) {
				const about = words(`${c.name} ${c.title} ${c.summary}`)
				for (const a of c.actions) {
					const own = words(`${a.name} ${a.description}`)
					const score = asked.reduce(
						(sum, w) =>
							sum +
							(own.some((o) => o.startsWith(w) || w.startsWith(o)) ? 2 : 0) +
							(about.some((o) => o.startsWith(w) || w.startsWith(o)) ? 1 : 0),
						0,
					)
					if (score > 0) {
						scored.push({
							score,
							line: `- ${c.name}.${a.name} [${a.kind}]: ${firstSentence(a.description) || "(no description)"}`,
						})
					}
				}
				if (c.error && about.some((o) => asked.some((w) => o.startsWith(w)))) {
					scored.push({ score: 1, line: `- ${c.name}: doesn't load: ${firstSentence(c.error)}` })
				}
			}
			scored.sort((a, b) => b.score - a.score)
			if (!scored.length) {
				return `No connector action matches "${query}". Connectors: ${all.map((c) => c.name).join(", ") || "(none yet)"}.\n${NO_CONNECTOR}`
			}
			return [
				...scored.slice(0, 25).map((s) => s.line),
				"",
				`Run one with ${CONNECTOR_TOOL_NAMES.read} (read) or ${CONNECTOR_TOOL_NAMES.act} (write, destructive); ${CONNECTOR_TOOL_NAMES.describe} gives its arguments.`,
			].join("\n")
		},
	})

	const guide = createTool<{ name: string }, string>({
		name: CONNECTOR_TOOL_NAMES.guide,
		description:
			'A connector\'s guide (its GUIDE.md) with its rules, its actions and their kinds, and where its files are. Read it before a connector\'s first write. name "build": the spec of a connector, how to build or extend one, and where your connectors folder is. name "rules": the user\'s rules for every connector, and where to add one.',
		inputSchema: {
			type: "object",
			properties: { name: { type: "string", description: 'The connector\'s name, "build" or "rules".' } },
			required: ["name"],
		},
		execute: async ({ name }, context) => {
			if (String(name).trim().toLowerCase() === "rules") {
				return [
					userRules() || "(No rules yet.)",
					"",
					`A rule the user gives for every connector goes in ${rulesFile()}, one line each: every session then gets it with these tools. One for a single connector goes in "rules" of its connector.json, one for a single action in its guide.watch.`,
				].join("\n")
			}
			if (String(name).trim().toLowerCase() === "build") {
				return deps.buildGuide().split("{{folder}}").join(deps.userFolder()).split("{{builtin}}").join(deps.builtinFolder)
			}
			const entry = await findConnector(String(name).trim())
			given.add(keyOf(context, entry))
			return connectorGuide(entry)
		},
	})

	const connectorGuide = (entry: ConnectorEntry): string =>
		[
			`# ${entry.title} (${entry.name})`,
			entry.summary,
			`Folder: ${entry.folder}${entry.builtin ? ` (bundled with Arbor, read-only: to change it, copy the folder into ${deps.userFolder()})` : ""}`,
			entry.error ? `ERROR: ${entry.error}` : undefined,
			...(entry.rules.length ? ["", "Rules:", ...entry.rules.map((rule) => `- ${rule}`)] : []),
			"",
			"Actions:",
			...entry.actions.map(
				(a) =>
					`- ${a.name} [${a.kind}]: ${firstSentence(a.description)}${a.guard ? ` Guard: ${guardText(entry.name, a.guard)}` : ""}${a.problem ? ` (can't be called: ${a.problem})` : ""}`,
			),
			"",
			readGuide(entry.folder) || `(No ${GUIDE_FILE} yet: write one in ${entry.folder}.)`,
			...(entry.gaps.length ? ["", ...gapLines(entry)] : []),
		]
			.filter((line) => line !== undefined)
			.join("\n")

	const describe = createTool<{ name: string; action: string }, string>({
		name: CONNECTOR_TOOL_NAMES.describe,
		description:
			"One connector action in full: what it does, its kind (read, write or destructive), its guide (when to use it, what it returns, its traps, an example) and the JSON schema of its arguments.",
		inputSchema: { type: "object", properties: nameAndAction, required: ["name", "action"] },
		execute: async ({ name, action }, context) => {
			const { entry, found } = await findAction(String(name), String(action))
			given.add(keyOf(context, entry, found))
			return [
				`${entry.name}.${found.name} [${found.kind}]`,
				found.description || "(no description)",
				`Call it with ${found.kind === "read" ? CONNECTOR_TOOL_NAMES.read : CONNECTOR_TOOL_NAMES.act}${found.kind === "destructive" ? " (the user is asked first)" : ""}.`,
				`Time limit: ${Math.round((found.timeoutSeconds ? found.timeoutSeconds * 1000 : deps.timeoutMs()) / 1000)} s`,
				howToUse(entry, found) || "(No guide yet.)",
				`Arguments (JSON schema): ${JSON.stringify(found.input, null, 2)}`,
				`Source: ${path.join(entry.folder, ACTIONS_FILE)}`,
			].join("\n")
		},
	})

	const read = createTool<{ name: string; action: string; args?: Record<string, unknown> }, string>({
		name: CONNECTOR_TOOL_NAMES.read,
		description:
			"Run a connector action that only looks (kind read): it changes nothing. An action that changes something goes through connectors_act.",
		inputSchema: { type: "object", properties: { ...nameAndAction, args: argsSchema }, required: ["name", "action"] },
		timeoutMs: TOOL_TIMEOUT_MS,
		execute: async ({ name, action, args }, context) => {
			const { entry, found } = await findAction(String(name), String(action))
			if (found.kind !== "read") {
				writeLog(deps, { tool: CONNECTOR_TOOL_NAMES.read, connector: entry.name, action: found.name, outcome: "refused" })
				throw new Error(
					`${entry.name}.${found.name} is a ${found.kind} action: call it with ${CONNECTOR_TOOL_NAMES.act}.`,
				)
			}
			const result = await runAction(CONNECTOR_TOOL_NAMES.read, entry, found, args ?? {}, context)
			const hasTraps = entry.rules.length > 0 || found.guide?.watch
			if (!hasTraps || knowsHow(context, entry, found)) {
				return result
			}
			given.add(keyOf(context, entry, found))
			return `${result}\n\n(How to use ${entry.name}.${found.name}, shown once:\n${howToUse(entry, found)})`
		},
	})

	const act = createTool<{ name: string; action: string; args?: Record<string, unknown> }, string>({
		name: CONNECTOR_TOOL_NAMES.act,
		description:
			"Run a connector action that changes something (kind write or destructive): sends, creates, edits, starts, deletes. A destructive action asks the user first; if they say no, nothing is done. Read a connector's guide before its first write: without that, the first call gives you the guide and doesn't run. An action with a guard is blocked, or runs only after the steps its guard names or when its check passes: do what it asks, and never work around it.",
		inputSchema: { type: "object", properties: { ...nameAndAction, args: argsSchema }, required: ["name", "action"] },
		timeoutMs: TOOL_TIMEOUT_MS,
		execute: async ({ name, action, args }, context) => {
			const { entry, found } = await findAction(String(name), String(action))
			const own = howToUse(entry, found)
			if (!found.guard?.blocked && (own || readGuide(entry.folder)) && !knowsHow(context, entry, found)) {
				given.add(keyOf(context, entry))
				writeLog(deps, {
					tool: CONNECTOR_TOOL_NAMES.act,
					connector: entry.name,
					action: found.name,
					outcome: "guide first",
				})
				return [
					`NOT RUN YET: nothing was done. This is the first change through "${entry.name}" in this session, so here is its guide. If the call still fits, make it again.`,
					"",
					connectorGuide(entry),
					"",
					`# ${entry.name}.${found.name}`,
					own,
				].join("\n")
			}
			return runAction(CONNECTOR_TOOL_NAMES.act, entry, found, args ?? {}, context)
		},
	})

	const status = createTool<Record<string, never>, string>({
		name: CONNECTOR_TOOL_NAMES.status,
		description:
			"The connectors' state: the folders they are read from, each connector with its action count by kind and any error (a connector that fails to load shows why here, and the others keep working), and today's call log.",
		inputSchema: { type: "object", properties: {} },
		execute: async () => {
			const all = await refresh()
			const lines = all.map((c) => {
				const kinds = ["read", "write", "destructive"]
					.map((k) => [k, c.actions.filter((a) => a.kind === k).length] as const)
					.filter(([, n]) => n > 0)
					.map(([k, n]) => `${n} ${k}`)
					.join(", ")
				const problems = c.actions.filter((a) => a.problem).map((a) => `${a.name}: ${a.problem}`)
				return [
					`- ${c.name}${c.builtin ? " (bundled)" : ""}: ${c.error ? `ERROR ${c.error}` : `${c.actions.length} actions (${kinds})`}`,
					...problems.map((p) => `    problem: ${p}`),
					...c.actions.flatMap((a) => (a.guard ? [`    guard: ${a.name}: ${guardText(c.name, a.guard)}`] : [])),
					...c.gaps.map((gap) => `    lacks: ${gap}`),
				].join("\n")
			})
			return [
				`Your connectors folder: ${deps.userFolder()}${fs.existsSync(deps.userFolder()) ? "" : " (doesn't exist yet: make it to add connectors)"}`,
				`Bundled connectors: ${deps.builtinFolder}`,
				`Watching for changes: ${deps.index.isWatching() ? "yes" : "no (each call still checks the folders)"}`,
				`Your rules for every connector: ${rulesFile()}${userRules() ? "" : " (none yet)"}`,
				`Today's call log: ${logFileFor(deps.logFolder(), deps.now?.() ?? new Date())}`,
				"",
				`Connectors (${all.length}):`,
				...(lines.length ? lines : ["(none)"]),
			].join("\n")
		},
	})

	const test = createTool<{ name: string }, string>({
		name: CONNECTOR_TOOL_NAMES.test,
		description: `Run a connector's tests (${TESTS_FOLDER}/*.test.mjs, node:test), check it against the spec (what its actions, their guides and guards must have) and report what passed. Run them after you add or change an action, before you call it for real.`,
		inputSchema: {
			type: "object",
			properties: { name: { type: "string", description: "The connector's name." } },
			required: ["name"],
		},
		timeoutMs: TOOL_TIMEOUT_MS,
		execute: async ({ name }, context) => {
			const entry = await findConnector(String(name))
			const files = testFiles(entry.folder)
			if (!files.length) {
				throw new Error(
					[
						`"${entry.name}" has no tests: add ${TESTS_FOLDER}/<name>.test.mjs (node:test) in ${entry.folder}.`,
						...gapLines(entry),
					].join("\n"),
				)
			}
			const started = Date.now()
			const result = await deps.runner.test(files, entry.folder, TEST_TIMEOUT_MS, context.signal)
			writeLog(deps, {
				tool: CONNECTOR_TOOL_NAMES.test,
				connector: entry.name,
				outcome: result.passed
					? entry.gaps.length
						? "spec not met"
						: "passed"
					: result.timedOut
						? "timed out"
						: "failed",
				ms: Date.now() - started,
			})
			const output = result.output.trim()
			return [
				result.passed
					? `Tests of ${entry.name}: passed.`
					: `Tests of ${entry.name}: FAILED${result.timedOut ? " (timed out)" : ""}.`,
				entry.error
					? `The connector itself doesn't load: ${entry.error}`
					: entry.gaps.length
						? `The spec: NOT MET, so it isn't finished.\n${gapLines(entry).join("\n")}`
						: "The spec: met.",
				output.length > 8000 ? `…${output.slice(-8000)}` : output,
			]
				.filter(Boolean)
				.join("\n")
		},
	})

	return [find, guide, describe, read, act, status, test] as AgentTool[]
}
