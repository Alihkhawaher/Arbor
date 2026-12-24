/** Looks at a command before it runs: what it reads, changes, loses and sends out. It prevents mistakes, not attackers. */

import type { Check, Need } from "../api";
import { asksOf, namesOf, onlyReads } from "./again";
import { oneLine } from "./args";
import { farPaths } from "./far";
import { isDevice, isFar, isFolder, isInside, isStrange, realPath, slashes } from "./files";
import { leavesOf } from "./leaves";
import { lossesOf, shownStep, type Copies } from "./losses";
import { asksToRead, isArbors, type Where } from "./places";
import { readLine, Unknown, type Known, type Shell } from "./reading";
import { filesOf, MOST_WORDS, stepsOf, withStarted, type Step } from "./steps";
import { DELETERS, EMPTIERS, GOES, LOSING, programName } from "./words";

export interface Look extends Pick<Check, "inPlan" | "changes"> {
	needs: Need[];
	copy: string[]; // The files and folders that it may take away or write over: a checkpoint of them has to be made before it runs.
	undo: string[]; // How to get back what git forgets the name of, for the model.
}

/** Without this variable, an Arbor started here would take itself for the user's and could ask nothing. */
const HIDES = /ARBOR_SESSION|\benv\s+(?:\S+\s+)*?(?:-|-\w{0,9}i\w{0,9}|--ignore-environment)\s|\benv:[\\/]?\w*\*|-UseNewEnvironment/i;

export async function lookAt(line: string, shell: Shell, where: Where, copies: Copies): Promise<Look> {
	const { folder } = where.session;
	const free: Look = { needs: [], inPlan: true, changes: [], copy: [], undo: [] };
	let known: Known | null = null;
	let unknown = "";
	try {
		known = shell !== "cmd" ? readLine(line, shell, folder, isFolder) : null;
	} catch (error) {
		if (!(error instanceof Unknown)) throw error;
		unknown = error.message;
	}
	if (known) {
		const reads = asksOf(known.paths, shell, where);
		if (known.does === "reads") return { ...free, needs: once(reads) };
		const { steps } = stepsOf(line, shell, folder);
		return { ...free, changes: undefined, needs: once([asCommand(namesOf(steps, where)), ...reads]) };
	}
	const { steps, sure, words } = stepsOf(line, shell, folder);
	const inPlan = `Plan mode runs only commands that are known to change nothing, and ${unknown || "this one"} isn't. Look with the other tools, or put it into the plan.`;
	if (words > MOST_WORDS) {
		const why = `The command has ${words.toLocaleString("en-US")} words, more than Arbor looks through`;
		return { needs: [{ why, always: true }], inPlan, copy: [folder], undo: [] };
	}
	const paths = pathsIn(steps);
	const needs: Need[] = [];
	const small = slashes(line).toLowerCase();
	const own = paths.find((path) => !isFar(path) && isArbors(where, path));
	if (own || small.includes(slashes(where.host.data).toLowerCase())) needs.push({ why: `Names one of Arbor's own files, which decide what is allowed: ${own ?? where.host.data}`, always: true });
	if (/\barbor\b/i.test(line) && HIDES.test(line)) needs.push({ why: "Starts another Arbor that doesn't know it was started by a session", always: true });
	const home = realPath(folder);
	// A link may lead there, too.
	const linked = paths.filter((path) => !isDevice(path) && (!isFar(path) || isInside(home, path)) && isStrange(path, home));
	const far = [...farPaths(steps), ...linked].map((path) => oneLine(path, 80));
	const rest = far.length > 3 ? ` and ${far.length - 3} more` : "";
	if (far.length) needs.push({ why: `Reaches for another computer, which may be told who the user is: ${far.slice(0, 3).join(", ")}${rest}`, always: true });
	const started = steps.flatMap(withStarted);
	const losses = await lossesOf(started, line, where, copies);
	needs.push(...losses.needs, ...(await leavesOf(started, where)));
	for (const step of steps) if (/^u?mount$/.test(step.name) && step.args.some((arg) => !arg.startsWith("-"))) {
		needs.push({ why: `Puts another folder in the place of one, for later commands, too: ${shownStep(step)}`, always: true });
	}
	for (const step of steps) if (step.blind) needs.push({ why: `Gives a shell code that can't be read here: ${shownStep(step)}`, always: true });
	if (!sure) {
		const word = line.split(/[\s;|&(){}"'`<>,[\]]+/)
			.find((word) => LOSING.has(programName(word)) || LOSING.has(word.toLowerCase()));
		if (word) needs.push({ why: `The command can't be read for sure, and has \`${oneLine(word, 40)}\` in it`, always: true });
	}
	needs.unshift(asCommand(sure ? namesOf(steps, where) : null));
	for (const step of steps) if (!onlyReads(step, where)) needs.push(...reads(step, where));
	return { needs: once(needs), inPlan, copy: losses.copy, undo: losses.undo };
}

function asCommand(names: string[] | null): Need {
	const why = "Runs a command";
	if (!names?.length) return { why };
	const label = `for ${names.map((name) => `\`${name}\``).join(", ")} in this project`;
	return { why, again: { keys: names.map((name) => `command:${name}`), label, until: "project" } };
}

/** Each reason once. */
function once(needs: Need[]): Need[] {
	const seen = new Set<string>();
	return needs.filter(({ why }) => !seen.has(why) && seen.add(why));
}

/** Files outside the project that it names, so that the user sees them. */
function reads(step: Step, where: Where): Need[] {
	if (GOES.has(step.name) || DELETERS.has(step.name) || EMPTIERS.has(step.name)) return [];
	// `/c del a.txt`, `/e/y`: options.
	const isOption = (text: string) => /^\/[\w?]*(?::|$)/.test(text) || (step.shell !== "bash" && /^(?:\/[\w?]{1,2}(?= |$)|(?:\/\w)+$)/.test(text));
	// A pattern may go through a link, and a `..` up from where one leads.
	const named = step.pieces.filter(({ text, stars }) => (stars || /^(?:~|[a-z]:)?[\\/]|(?:^|[\\/])\.\.(?=[\\/]|$)/i.test(text)) && !isOption(text));
	return named.flatMap((name) => filesOf(name, step) ?? []).flatMap((path) => (isFar(path) ? [] : asksToRead(where, path) ?? []));
}

/** Every word that may be a file, by its whole path. */
function pathsIn(steps: Step[]): string[] {
	const paths = new Set<string>();
	for (const step of steps) {
		for (const piece of [...step.pieces, ...step.command.reads, ...step.command.writes.map(({ name }) => name)]) {
			const { text } = piece;
			// In quotes it is rather for the program: `grep 'a.*b'`.
			const isOther = piece.quoted && /[*?]/.test(text) && (step.shell === "bash" || /\.\*|[\^$|+(]/.test(text));
			if (!text || text.length > 1_000 || text.includes("\n") || isOther) continue;
			const values = text.startsWith("-") || /^\w+=/.test(text) ? [text.slice(text.search(/[=:]/) + 1)] : [text.replace(/^@/, "")];
			// Bash looks at what is before a `..`, too.
			for (const climb of step.shell === "bash" ? text.matchAll(/(?<=[^\\/.])[\\/]+\.\.(?=[\\/]|$)/g) : []) values.push(text.slice(0, climb.index));
			for (const value of values) for (const path of filesOf({ ...piece, text: value }, step) ?? []) paths.add(path);
		}
	}
	return [...paths];
}
