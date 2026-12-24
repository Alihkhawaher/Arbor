/**
 * What holds a dangerous action back. The model writes these files itself, so Arbor remembers the strictest guard it has seen of an
 * action: one that has less of it now asks the user. That is against mistakes, not against a model that means harm.
 */

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Fields } from "../util";
import type { Action, Guard, Kind, Step } from "./format";

export interface Protection { kind: Kind; guard?: Guard }

const LEAVE = "Don't get around it with a command, a script, another action or a change of the guard: only the user lifts it.";

export const idOf = (connector: string, action: string) => (action.includes(".") ? action : `${connector}.${action}`);

function stepText(connector: string, { action, same, minutes }: Step): string {
	const limits = [
		same?.length && `the same ${same.join(", ")}`, minutes && `within ${minutes} minutes`,
	].filter(Boolean).join(", ");
	return `${idOf(connector, action)}${limits && ` (${limits})`}`;
}

/** A guard in words, on one line. */
export function guardText(connector: string, { why, blocked, after, check }: Guard): string {
	const holds = blocked ? ["Blocked: it doesn't run"] : [
		after?.length && `Only after these, in the same session: ${after.map((step) => stepText(connector, step)).join("; ")}`,
		check && "Only when its own check passes",
	].filter(Boolean);
	return `${holds.join(". ")}. Why: ${why}`;
}

export const protectionOf = ({ kind, guard }: Action): Protection => JSON.parse(JSON.stringify({ kind, guard }));

/** What a lasting yes is for: this action as long as it is of this kind, has this guard and says that it does this. */
export function yesKey(connector: string, { name, kind, guard, about }: Action): string {
	const said = createHash("sha256").update(JSON.stringify([kind, guard ?? null, about])).digest("hex").slice(0, 16);
	return `connector:${connector}.${name}@${said}`;
}

export function isLooser(before: Protection | undefined, now: Protection): boolean {
	if (!before) return false;
	if (before.kind === "destructive" && now.kind !== "destructive") return true;
	if (now.guard?.blocked) return false;
	return !!before.guard?.blocked || (!!before.guard?.check && !now.guard?.check)
		|| (before.guard?.after ?? []).some((step) => !now.guard?.after?.some((other) => isDeepStrictEqual(step, other)));
}

/** What ran without an error, in each session, as long as the program runs. */
export class Steps {
	private readonly done = new Map<string, { id: string; args: Fields; at: number }[]>();

	add(session: string, id: string, args: Fields): void {
		const others = (this.done.get(session) ?? []).filter((step) => step.id !== id || !isDeepStrictEqual(step.args, args));
		this.done.set(session, [...others, { id, args, at: Date.now() }]);
	}

	forget(session: string): void {
		this.done.delete(session);
	}

	/** Why the guard holds this call back; empty when it doesn't. Its own check comes later, in the connector's process. */
	hold(session: string, connector: string, { name, guard }: Action, args: Fields): string {
		if (!guard) return "";
		if (guard.blocked)
			return `${connector}.${name} is blocked, and nothing was done.\nWhy: ${guard.why}\nTell the user, and what you can `
				+ `do instead. ${LEAVE}`;
		const missing = (guard.after ?? []).filter(({ action, same, minutes }) =>
			!this.done.get(session)?.some((ran) => ran.id === idOf(connector, action)
				&& (!minutes || Date.now() - ran.at <= minutes * 60_000)
				&& (same ?? []).every((arg) => isDeepStrictEqual(ran.args[arg], args[arg]))));
		if (!missing.length) return "";
		return `${connector}.${name} is held back by its guard, and nothing was done.\nWhy: ${guard.why}\nFirst, in this session:\n`
			+ `${missing.map((step) => `- ${stepText(connector, step)}`).join("\n")}\n`
			+ `Read what they give; if all is well, make this call again. ${LEAVE}`;
	}
}
