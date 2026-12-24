/** Reading what a model gave a tool, and writing times for it. Models give numbers as texts and leave out what is empty. */

import type { Args, Told } from "../api";

export const text = (args: Args, key: string): string => {
	const value = args[key];
	return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
};

/** Null when it isn't there. What isn't a number is a fault: without a word about it, the answer would be to another question. */
export function number(args: Args, key: string): number | null {
	const value = text(args, key);
	if (!value) return null;
	if (!Number.isFinite(Number(value))) throw new Error(`"${key}" must be a number, such as 7, but is "${value}".`);
	return Number(value);
}

/** What the user changed on a page, for the history. The two texts only where all of it can be shown: never of what may hold a key. */
export function toldOf(kind: Told["kind"], name: string, state: Told["state"], before: string | null = null, after: string | null = null): Told {
	const lost = (one: string | null, other: string | null) => one?.split("\n").filter((line) => !other?.split("\n").includes(line)).length ?? 0;
	return { kind, name, path: null, state, added: lost(after, before), removed: lost(before, after), kept: false, before, after, edit: null };
}

/** By this computer's clock: 2026-12-31 18:05. */
export function date(at: number): string {
	const time = new Date(at);
	const two = (value: number) => String(value).padStart(2, "0");
	return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())} ${two(time.getHours())}:${two(time.getMinutes())}`;
}
