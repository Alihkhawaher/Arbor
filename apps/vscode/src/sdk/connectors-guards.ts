/**
 * The guards of dangerous connector actions. An action's `guard` (actions.mjs) blocks it, holds it until other
 * actions ran in the same session, or checks with a function of its own whether it may run now, and says why. Arbor
 * holds it, so it counts whatever a model remembers.
 *
 * - Steps: an action that ran without an error is remembered for its session, with its arguments, in memory only.
 * - Check: runs in the connector's own process, right before the action (runner.mjs); only `true` lets it run.
 * - Loosening: the model writes these files itself, so the strictest protection seen of an action (its guard, and
 *   being destructive, which asks) is kept in a file of Arbor's. An action that has less than that asks the user first.
 *
 * It holds calls through the connectors' tools. A command that does the same thing goes by the rules for commands.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { isDeepStrictEqual } from "node:util"
import type { ActionGuard, ConnectorAction, ConnectorEntry, ConnectorKind, GuardStep } from "./connectors"

export const ONLY_THE_USER =
	"Don't get around the guard with a command, a script, another action or an edit of it: only the user lifts it."

interface Protection {
	kind: ConnectorKind
	guard?: ActionGuard
}

function idOf(connector: string, action: string): string {
	return action.includes(".") ? action : `${connector}.${action}`
}

/** One step in words: `board.back_up (the same device, within 60 minutes)`. */
function stepText(connector: string, step: GuardStep): string {
	const limits = [
		step.same?.length ? `the same ${step.same.join(", ")}` : undefined,
		step.minutes ? `within ${step.minutes} minutes` : undefined,
	].filter(Boolean)
	return `${idOf(connector, step.action)}${limits.length ? ` (${limits.join(", ")})` : ""}`
}

/** What a guard says, on one line. */
export function guardText(connector: string, guard: ActionGuard): string {
	const steps = (guard.after ?? []).map((step) => stepText(connector, step)).join("; ")
	const holds = guard.blocked
		? ["BLOCKED, it doesn't run"]
		: [steps && `only after, in this session: ${steps}`, guard.check && "only when its own check passes"].filter(Boolean)
	return `${holds.join("; ")}. Why: ${guard.why}`
}

function isLooser(before: Protection, now: Protection): boolean {
	if (before.kind === "destructive" && now.kind !== "destructive") {
		return true
	}
	if (now.guard?.blocked) {
		return false
	}
	return (
		!!before.guard?.blocked ||
		// Whether another check is as good can't be told, so a changed one counts as looser.
		(!!before.guard?.check && before.guard.check !== now.guard?.check) ||
		(before.guard?.after ?? []).some((step) => !now.guard?.after?.some((other) => isDeepStrictEqual(step, other)))
	)
}

export class ConnectorGuards {
	private readonly done = new Map<string, { id: string; args: Record<string, unknown>; at: number }[]>()

	/** @param file Where the protections seen are kept: Arbor's own storage, not the connectors folder. */
	constructor(
		private readonly file: () => string,
		private readonly now: () => Date = () => new Date(),
	) {}

	/** Keeps the protection of every action that has one; one that has less than before keeps the old one. */
	remember(entries: ConnectorEntry[]): void {
		const seen = this.read()
		let changed = false
		for (const entry of entries) {
			for (const action of entry.actions.filter((action) => !action.problem)) {
				const id = idOf(entry.name, action.name)
				const now = protectionOf(action)
				const before = seen[id]
				const isNew = before
					? !isLooser(before, now) && !isDeepStrictEqual(before, now)
					: now.guard || now.kind === "destructive"
				if (isNew) {
					seen[id] = now
					changed = true
				}
			}
		}
		if (changed) {
			this.write(seen)
		}
	}

	/** What an action was protected by, when it has less than that now. */
	loosened(entry: ConnectorEntry, action: ConnectorAction): string | undefined {
		const before = this.read()[idOf(entry.name, action.name)]
		if (!before || !isLooser(before, protectionOf(action))) {
			return undefined
		}
		return [
			before.guard ? guardText(entry.name, before.guard) : undefined,
			before.guard?.check && action.guard?.check && before.guard.check !== action.guard.check
				? "The function that checks it was changed since."
				: undefined,
			before.kind === "destructive" && action.kind !== "destructive"
				? "It counted as destructive, so you were asked before each run."
				: undefined,
		]
			.filter(Boolean)
			.join("\n")
	}

	/** The user agreed to the protection an action has now. */
	accept(entry: ConnectorEntry, action: ConnectorAction): void {
		this.write({ ...this.read(), [idOf(entry.name, action.name)]: protectionOf(action) })
	}

	/** An action ran without an error: it counts as a step of others. */
	ran(session: string, entry: ConnectorEntry, action: ConnectorAction, args: Record<string, unknown>): void {
		const id = idOf(entry.name, action.name)
		const steps = (this.done.get(session) ?? []).filter((step) => step.id !== id || !isDeepStrictEqual(step.args, args))
		this.done.set(session, [...steps, { id, args, at: this.now().getTime() }])
	}

	/** Why an action can't run now, if it can't. */
	held(session: string, entry: ConnectorEntry, action: ConnectorAction, args: Record<string, unknown>): string | undefined {
		const { guard } = action
		if (!guard) {
			return undefined
		}
		const name = `${entry.name}.${action.name}`
		if (guard.blocked) {
			return `${name} is BLOCKED: nothing was done.\nWhy: ${guard.why}\nTell the user this, and what you can do instead. ${ONLY_THE_USER}`
		}
		const done = this.done.get(session) ?? []
		const missing = (guard.after ?? []).filter(
			(step) =>
				!done.some(
					(ran) =>
						ran.id === idOf(entry.name, step.action) &&
						(!step.minutes || this.now().getTime() - ran.at <= step.minutes * 60_000) &&
						(step.same ?? []).every((arg) => isDeepStrictEqual(ran.args[arg], args[arg])),
				),
		)
		return missing.length
			? [
					`${name} is held by its guard: nothing was done.`,
					`Why: ${guard.why}`,
					"First, in this session:",
					...missing.map((step) => `- ${stepText(entry.name, step)}`),
					`Read what each gives back; if all is well, make this call again. ${ONLY_THE_USER}`,
				].join("\n")
			: undefined
	}

	private read(): Record<string, Protection> {
		try {
			return JSON.parse(fs.readFileSync(this.file(), "utf8"))
		} catch {
			return {}
		}
	}

	private write(seen: Record<string, Protection>): void {
		const file = this.file()
		fs.mkdirSync(path.dirname(file), { recursive: true })
		// Written beside it and moved over it, so one cut short doesn't lose the protections.
		fs.writeFileSync(`${file}.new`, `${JSON.stringify(seen, null, "\t")}\n`)
		fs.renameSync(`${file}.new`, file)
	}
}

function protectionOf(action: ConnectorAction): Protection {
	// As it reads back from the file: without the fields that aren't set.
	return JSON.parse(JSON.stringify({ kind: action.kind, guard: action.guard }))
}
