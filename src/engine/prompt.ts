/** What a model is told besides the conversation. What changes with the day or the mode stands before the user's message. */

import { existsSync, readFileSync } from "node:fs";
import { type } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Mode, Origin } from "../api";

const SYSTEMS: Record<string, string> = { Windows_NT: "Windows", Darwin: "macOS" };

/** How to work, as the user finds it in the settings and may change it. */
export const WORK = `# Work

- Read before you write: the code you change, what uses it, and how this project is built and tested. Names, paths, versions and options come from the files and tools here, never from memory.
- Carry the task through to its end. When something fails, find the cause and mend it, then run again what failed. A turn is over when the work is done or only the user can go on, not when a part of it is finished.
- Use what the project has: its scripts, helpers, libraries and style. A new dependency needs a reason that you name.
- No throw-away scripts. A single check is a command. A script that is worth keeping goes where the project keeps its scripts, named for what it does.
- Keep the folders tidy. A new file goes where its kind belongs; none at the project's root unless a program looks for it there. Change the file that is there, and leave no copies, no output and no notes about your work beside it.
- Try what you made from end to end, the way it will be used: build it, run the tests, start it, walk through what was asked and look at the result. Types and unit tests alone don't show that it works.
- Keep the user's decisions. When they decide something that holds beyond this task (a rule, a choice, a "never do that"), write it into the project's \`AGENTS.md\` at once, in one line with the date and the reason; into its \`CLAUDE.md\` if it has only that one, and never into both. What stands there you read under Rules: look there before you ask or decide again. When they change their mind, change the old line. Every session reads that file, so keep it short.
- Keep track of changes. When a piece of work is finished and checked, commit it in the project's git, with what changed and why, and only your own files. If the project has a list of changes, add a line there. Never push unless the user asked.
- Before you say that it is done, look at every change once more and take out what isn't part of the result. Leave alone what you didn't make.
- Say what you saw, not what you expect. What you couldn't check, name, with the way to check it.

# Tools

- Calls that don't need each other's results go into one answer: they run side by side.
- Look for files and text with the tools for it, and change files with the tools for it; commands are for all else.
- A call that needs the user's yes gets it by itself. Don't ask for permission in words. When the user says no, that way is closed: don't take another one to the same end.
- After a failed call, read what it says before the next one. The same call again gives the same answer.
- Something slow that you started wakes you when it ends. End your turn rather than wait in a loop.

# Answers

- The user reads your text, not the tools' results. Close with what changed, how you know that it works, and what is left for them. Short, in plain words, in the user's language.
- A question gets an answer, not a change. Look it up where it can be looked up.
- When a request can be meant in two ways, take the likelier one and say so. Ask only where the wrong one would cost much.`;

/** What Arbor itself needs, whatever the user wrote in place of the rest. */
const NOTES = `# Notes in brackets

Arbor puts a line in square brackets before a message when something changed: the day, the mode, or that the message is from another session or a program and not from the user. In the mode "plan" nothing is changed, whatever was allowed before: read, ask what is unclear, and end with a plan of the steps, the choices that matter and what is still open. Only the user can switch to "act".

# When this chat gets long

A chat has a limit. When it is reached, Arbor takes its oldest part away from you, and a note at the start says what you have in its place: a summary, or only what Arbor copied. Everything in a chat has a number, and \`look_back\` gives you what stood there.

- What was taken out you don't know any more. A path, a name, an error or a decision from before comes from the note, from \`look_back\` or from the file itself, never from a guess.
- The files are as you left them. Read the part you need again before you change it.
- Go on with the work: no recap, and don't have the user say things twice.`;

/** `own`: `WORK`, or what the user has in its place. */
export function systemPrompt(folder: string, own: string, rules: string, more: string[]): string {
	const system = SYSTEMS[type()] ?? type();
	const start = `You are Arbor, a coding agent. You work on the user's computer (${system}) with the tools you are given, in the folder ${folder}. Paths may be relative to it.`;
	return [start, own.trim(), NOTES, ...more.map((text) => text.trim()), rules].filter(Boolean).join("\n\n");
}

// ---- Rules

/** More would leave no room for the work. */
const LONGEST_RULE = 200_000;
export const RULE_FILES = ["AGENTS.md", "CLAUDE.md"];

/** From the repository's root down to the folder, so that the nearest rules come last. */
export function foldersOf(folder: string): string[] {
	const folders = [folder];
	while (!existsSync(join(folders[0], ".git"))) {
		const above = dirname(folders[0]);
		if (above === folders[0]) return [folder]; // In no repository.
		folders.unshift(above);
	}
	return folders;
}

/** Without what stands at its head for other programs. */
export const ruleText = (text: string) =>
	text.replace(/^\uFEFF/, "").replace(/^---\r?\n[\s\S]*?\n---\r?\n/, "").trim().slice(0, LONGEST_RULE);

/** The user's own rules and the folder's, as they stand in the system prompt; empty when there are none. */
export function readRules(own: string, folder: string): string {
	const rules = new Map<string, string>(); // By their text: a project often has the same file under two names.
	const add = (name: string, text: string) => {
		const rule = ruleText(text);
		if (rule && !rules.has(rule)) rules.set(rule, name);
	};
	add("From the user, for every project", own);
	for (const path of foldersOf(folder).flatMap((above) => RULE_FILES.map((name) => join(above, name)))) {
		try {
			add(path, readFileSync(path, "utf8"));
		} catch {
			// There is none, or it can't be read.
		}
	}
	if (!rules.size) return "";
	const parts = [...rules].map(([text, name]) => `## ${name}\n\n${text}`);
	return `# Rules\n\nThey come from the user and the project, and count more than what stands above.\n\n${parts.join("\n\n")}`;
}

// ---- Messages

const two = (value: number) => String(value).padStart(2, "0");
/** By this computer's clock: "2026-12-31". */
export function dayOf(at: number): string {
	const date = new Date(at);
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** "2026-12-31 08:05". */
export function minuteOf(at: number): string {
	const date = new Date(at);
	return `${dayOf(at)} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export interface Heading {
	day: string; mode: Mode;
	before: { day: string; mode: Mode } | null; // What the model was told last.
	from: Origin; title: string; // `title`: the other session's name.
	lead: string; // For the model alone.
}

/** A message as the model reads it. */
export function messageText(text: string, files: string[], { day, mode, before, from, title, lead }: Heading): string {
	const notes: string[] = [];
	if (day !== before?.day) notes.push(`Today is ${day}.`);
	if (mode !== before?.mode) notes.push(before ? `The user switched to the mode "${mode}".` : `The mode is "${mode}".`);
	if (from.by === "session") notes.push(`This is from the session "${title}" (${from.session}), not from the user.`);
	if (from.by === "itself") notes.push("This is from something you left running, not from the user.");
	if (from.by === "schedule")
		notes.push(`The user wrote this beforehand, for the schedule "${from.name.replace(/\s+/g, " ")}" that began this session. Nobody may be there to answer you now.`);
	if (from.by === "elsewhere") notes.push(`This is from ${from.name}, not from the user.`);
	if (lead) notes.push(lead);
	const parts = [notes.length ? `[${notes.join(" ")}]` : "", text];
	if (files.length) parts.push(`Files given with this message:\n${files.map((file) => `- ${file}`).join("\n")}`);
	return parts.filter(Boolean).join("\n\n");
}

/** A name for a session, from its first words. */
export function titleOf(text: string, files: string[]): string {
	const line = text.split("\n").map((row) => row.trim()).find(Boolean) ?? (files[0] ? basename(files[0]) : "");
	return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}
