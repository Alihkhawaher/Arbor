/** The arguments of a call, as models write them: by other tools' names, a list where one thing is wanted, a number in quotes. */

import type { Args, Check, ToolContext } from "../api";

/** What else a name is called by coding models and in chats of older versions. */
export const ALSO: Record<string, string[]> = {
	file_path: ["path", "absolute_path", "file", "filename", "paths", "files"],
	old_string: ["old_str", "old_text"],
	new_string: ["new_str", "new_text"],
	replace_all: ["allow_multiple"],
	content: ["file_text", "text", "contents", "new_text"],
	command: ["cmd", "commands", "script"],
	pattern: ["query", "regex", "queries"],
	path: ["dir_path", "directory", "folder"],
	glob: ["include"],
	offset: ["start_line"],
	url: ["requests", "urls"],
	skill: ["name"],
};

const plain = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");

/** `{files: [{path: "a"}]}`, which older chats have, as `{path: "a"}`. */
function flat(args: Args): Args {
	const out: Args = {};
	for (const [name, value] of Object.entries(args)) {
		const list = typeof value === "string" && /^\s*\[\s*["{]/.test(value) ? parsed(value) : value;
		const one = Array.isArray(list) && list.length === 1 ? list[0] : list;
		if (one && typeof one === "object" && !Array.isArray(one)) Object.assign(out, one);
		else out[name] = Array.isArray(one) ? one : Array.isArray(list) ? one : value;
	}
	return out;
}

function parsed(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

function find(args: Args, name: string): unknown {
	const own = flat(args);
	for (const wanted of [name, ...(ALSO[name] ?? [])]) {
		const key = Object.keys(own).find((key) => plain(key) === plain(wanted));
		if (key !== undefined && own[key] !== null && own[key] !== undefined) return own[key];
	}
	return undefined;
}

/** A text; undefined when it isn't given. */
export function textOf(args: Args, name: string): string | undefined {
	const value = find(args, name);
	if (value === undefined) return undefined;
	if (Array.isArray(value)) {
		throw new Error(`Nothing was done: "${name}" takes one text, not a list of ${value.length}. Make a call for each; they can go in one reply.`);
	}
	if (typeof value === "object") throw new Error(`Nothing was done: "${name}" must be a text.`);
	return String(value);
}

export function neededText(args: Args, name: string): string {
	const value = textOf(args, name);
	if (value === undefined || value.trim() === "") throw new Error(`Nothing was done: "${name}" is missing or empty.`);
	return value;
}

export function numberOf(args: Args, name: string): number | undefined {
	const value = find(args, name);
	if (value === undefined || value === "") return undefined;
	const number = Number(value);
	if (!Number.isInteger(number)) throw new Error(`"${name}" must be a whole number, but is ${JSON.stringify(value)}.`);
	return number;
}

export const isTrue = (args: Args, name: string) => ["true", "1", "yes"].includes(String(find(args, name)).toLowerCase());

export function listOf(args: Args, name: string): string[] {
	const value = args[name];
	const list = typeof value === "string" ? parsed(value) : value;
	return (Array.isArray(list) ? list : list === undefined || list === null ? [] : [list]).map((one) =>
		typeof one === "object" && one ? String(Object.values(one)[0]) : String(one),
	);
}

/** The arguments as a tool with this schema reads them, under its own names. Those that it will refuse stay as they are. */
export function namedBy(schema: Record<string, unknown>, args: Args): Args {
	const out = { ...args };
	for (const [name, { type }] of Object.entries(schema.properties as Record<string, { type: string }>)) {
		try {
			const isGiven = (type === "array" ? args[name] : find(args, name)) != null;
			const read = type === "array" ? listOf : type === "integer" ? numberOf : type === "boolean" ? isTrue : textOf;
			const value = isGiven ? read(args, name) : undefined;
			if (value !== undefined) out[name] = value;
		} catch {}
	}
	return out;
}

/** The schema of flat arguments: `[type, about]` by name; those whose name ends in "?" may be left out. */
export function schema(fields: Record<string, ["string" | "integer" | "boolean" | "array", string]>): Record<string, unknown> {
	const properties: Record<string, unknown> = {};
	for (const [name, [type, description]] of Object.entries(fields)) {
		properties[name.replace("?", "")] = { type, ...(type === "array" ? { items: { type: "string" } } : {}), description };
	}
	const required = Object.keys(fields).filter((name) => !name.endsWith("?"));
	return { type: "object", properties, required, additionalProperties: false };
}

export function stopIfAsked({ signal }: Pick<ToolContext, "signal">): void {
	if (signal.aborted) throw new Error("The user stopped this call.");
}

/** One line of at most so many characters. */
export function oneLine(text: string, most = 100): string {
	const line = text.trim().replace(/\s+/g, " ");
	return line.length > most ? `${line.slice(0, most - 1)}…` : line;
}

/** The detail of a call whose title has only a part of this text: the user says yes to all of it. */
export const wholeOf = (text: string, most: number): Pick<Check, "detail" | "detailKind"> =>
	(oneLine(text, most) === text ? {} : { detail: text, detailKind: "text" });

export const count = (number: number, one: string, many = `${one}s`) =>
	`${number.toLocaleString("en-US")} ${number === 1 ? one : many}`;

/** What went wrong with a file, in words. */
export function reason(error: unknown): string {
	const { code, message } = error as NodeJS.ErrnoException;
	const words: Record<string, string> = {
		ENOENT: "it isn't there", EACCES: "access is denied", EPERM: "access is denied, or a program has it open",
		EBUSY: "another program has it open", ENOSPC: "the disk is full", EISDIR: "it is a folder",
			ENOTDIR: "a part of its path is a file",
		EROFS: "the disk can't be written", ENAMETOOLONG: "its name is too long", EXDEV: "it is on another drive",
	};
	return words[code ?? ""] ?? message ?? String(error);
}
