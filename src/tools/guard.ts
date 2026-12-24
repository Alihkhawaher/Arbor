/** Looks at a command before it runs: what it reads, changes, loses and sends out. It prevents mistakes, not attackers. */

import type { Check, Need, ToolContext } from "../api";
import { asksOf, followPipes, namesOf, onlyReads } from "./again";
import { ask } from "./git";
import { oneLine } from "./args";
import { farPaths, isCompared } from "./far";
import { atOnce, isDevice, isFar, isFolder, isInside, isStrange, pathOf, pathsFor, realPath } from "./files";
import { leavesOf } from "./leaves";
import { foldersOfGit, lossesOf, shownStep, type Copies } from "./losses";
import { notKept } from "./kept";
import { asksToRead, CHANGES_SKILLS, isArbors, isSkill, namesArbors, skillsIn, withoutSkills, type Where } from "./places";
import type { Piece } from "./line";
import { readLine, Unknown, type Known, type Shell } from "./reading";
import { driftOf, filesOf, MOST_WORDS, stepsOf, withStarted, type Step } from "./steps";
import { DELETERS, EMPTIERS, GOES, hasLetter, LANGUAGES, lists, LOSING, NOWHERE, ofGit, programName, RUNNERS, SHELLS } from "./words";

export interface Look extends Pick<Check, "inPlan" | "changes" | "to"> {
	needs: Need[];
	copy: string[]; // The files and folders that it may take away or write over: a checkpoint of them has to be made before it runs.
	undo: string[]; // How to get back what git forgets the name of, for the model.
	keeps?: string; // The folder of the shared skills, when it may change them: all in it has to be copied before, and looked at after.
}

type Asker = Where & Pick<ToolContext, "foreign">;

/** Without this variable, an Arbor started here would take itself for the user's and could ask nothing. */
const HIDES = /ARBOR_SESSION|\benv\s+(?:\S+\s+)*?(?:-|-\w{0,9}i\w{0,9}|--ignore-environment)\s|\benv:[\\/]?\w*\*|-UseNewEnvironment/i;

/** `isLeft`: it is to be left running. */
export async function lookAt(line: string, shell: Shell, where: Asker, copies: Copies, isLeft = false): Promise<Look> {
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
	if (known && (known.does === "reads" || !atOnce(() => known?.paths.some((path) => !isFar(path) && isSkill(where, path))))) {
		const { paths } = known;
		const reads = atOnce(() => asksOf(paths, shell, where));
		if (known.does === "reads") return { ...free, needs: once(reads) };
		const { steps } = stepsOf(line, shell, folder);
		followPipes(steps, where);
		return { ...free, changes: undefined, needs: once([...asCommand(namesOf(steps, where), where), ...reads]) };
	}
	const { steps, sure, words } = stepsOf(line, shell, folder);
	const inPlan = `Plan mode runs only commands that are known to change nothing, and ${unknown || "this one"} isn't. Look with the other tools, or put it into the plan.`;
	if (words > MOST_WORDS) {
		const why = `The command has ${words.toLocaleString("en-US")} words, more than Arbor looks through`;
		return { needs: [{ why, always: true }], inPlan, copy: [folder], undo: [] };
	}
	await openAliases(steps);
	followPipes(steps, where);
	const paths = atOnce(() => pathsIn(steps));
	const needs: Need[] = [];
	const messages = steps.filter(({ name }) => name === "git" || name === "gh")
		.flatMap(({ args }) => args.filter((_, at) => /^(?:-[a-z]*m|--(?:message|body|title))$/.test(args[at - 1] ?? "")));
	const { data } = where.host;
	const skills = atOnce(() => paths.filter((path) => !isFar(path) && isSkill(where, path)));
	const own = atOnce(() => paths.find((path) => !isFar(path) && isArbors(where, path) && !isSkill(where, path)));
	const bare = (text: string) => withoutSkills(text, data);
	let keeps: string | undefined;
	if (!own && !namesArbors(bare(line), messages.map(bare), data)) {
		if (skills.length || namesArbors(line, messages, data)) {
			const trouble = !sure || !skills.length ? NOT_READ : unkept(steps, line, isLeft, where) ?? notKept(skillsIn(where), skills);
			if (trouble === null) keeps = skillsIn(where);
			needs.push(trouble === null ? { why: CHANGES_SKILLS } : { why: `${CHANGES_SKILLS}, and no copy would hold all of it: ${trouble}`, always: true });
		}
	} else needs.push({ why: `Names one of Arbor's own files, which decide what is allowed: ${own ?? data}`, always: true });
	if (/\barbor\b/i.test(line) && HIDES.test(line)) needs.push({ why: "Starts another Arbor that doesn't know it was started by a session", always: true });
	const home = realPath(folder);
	// A link may lead there, too.
	const linked = atOnce(() => paths.filter((path) => !isDevice(path) && (!isFar(path) || isInside(home, path)) && isStrange(path, home)));
	const far = [...farPaths(steps), ...linked].map((path) => oneLine(path, 80));
	const rest = far.length > 3 ? ` and ${far.length - 3} more` : "";
	if (far.length) needs.push({ why: `Reaches for another computer, which may be told who the user is: ${far.slice(0, 3).join(", ")}${rest}`, always: true });
	const started = steps.flatMap(withStarted);
	const losses = await lossesOf(started, line, where, keeps ? besides(copies, where) : copies);
	const { needs: leaving, to } = await leavesOf(started, where);
	needs.push(...losses.needs, ...leaving);
	for (const step of steps) if (/^u?mount$/.test(step.name) && step.args.some((arg) => !arg.startsWith("-"))) {
		needs.push({ why: `Puts another folder in the place of one, for later commands, too: ${shownStep(step)}`, always: true });
	}
	for (const step of steps) if (step.blind) needs.push({ why: `Gives a shell code that can't be read here: ${shownStep(step).trim() || step.command.calls.join(", ")}`, always: true });
	if (!sure) {
		const word = line.split(/[\s;|&(){}"'`<>,[\]]+/)
			.find((word) => LOSING.has(programName(word)) || LOSING.has(word.toLowerCase()));
		if (word) needs.push({ why: `The command can't be read for sure, and has \`${oneLine(word, 40)}\` in it`, always: true });
	}
	needs.unshift(...asCommand(sure ? namesOf(steps, where) : null, where));
	needs.push(...atOnce(() => steps.flatMap((step) => reads(step, where))));
	const copy = keeps ? losses.copy.filter((path) => isFar(path) || !isSkill(where, path)) : losses.copy;
	return { needs: once(needs), inPlan, copy, undo: losses.undo, keeps, ...(to.length ? { to } : {}) };
}

/** What the copy of the skills holds needs no checkpoint. */
const besides = (copies: Copies, where: Where): Copies => ({
	now: (...all) => copies.now(...all),
	async without(session, paths) {
		const isKept = atOnce(() => paths.map((path) => !isFar(path) && isSkill(where, path)));
		const rest = await copies.without(session, paths.filter((_, at) => !isKept[at]));
		return isKept.map((is) => (is ? null : rest.shift() ?? null));
	},
});

const NOT_READ = "the line can't be read for sure";
/** Why nobody can say that a line, which names the shared skills, changes nothing else of Arbor's and is through at its end. */
function unkept(steps: Step[], line: string, isLeft: boolean, where: Where): string | null {
	const isBash = steps[0]?.shell === "bash";
	if (isLeft || (isBash ? /(?<![&<>|])&(?![&>])/ : /&\s*$/).test(line) || /\b(?:nohup|setsid|disown|coproc)\b/.test(line)) return "it is left running";
	const wordsOf = ({ first, pieces, before, command }: Step) => [...first ? [first] : [], ...pieces, ...before, ...command.reads, ...command.writes.map(({ name }) => name)];
	if (steps.some((step) => !step.at.length || wordsOf(step).some((word) => word.open && !filesOf(word, step)))) return NOT_READ;
	if (steps.some((step) => step.command.calls.length > 0 || (!step.inner && [SHELLS, LANGUAGES, RUNNERS].some((names) => names.has(step.name)))
		|| (step.first && (step.shell === "cmd" || /[\\/]/.test(step.first.text)) && atOnce(() => filesOf(step.first as Piece, step)?.some((path) => !isFar(path) && isSkill(where, path)))))) return "it starts code";
	const isLink = ({ name, args }: Step) => /^(?:ln|link|mklink|subst|new-psdrive|ndr|mount)$/.test(name) || (/^(?:new-item|ni)$/.test(name) && args.some((arg) => /link|junction/i.test(arg)))
		|| (name === "cp" && (hasLetter(args, "l") || hasLetter(args, "s") || args.some((arg) => /^--(?:symbolic-)?link/.test(arg))));
	return steps.some(isLink) ? "it makes a link" : null;
}

/** Puts what an alias of git's stands for in its place: git tells it without running it. */
async function openAliases(steps: Step[]): Promise<void> {
	for (let at = 0, opened = 0; at < steps.length; at++) {
		const step = steps[at];
		const [sub, rest] = step.name === "git" ? ofGit(step.args) : ["", []];
		const [folder] = foldersOfGit(step);
		if (!/^[a-z][\w-]*$/i.test(sub) || lists.GITS.has(sub) || !folder || opened > 9) continue;
		const given = step.args.flatMap((arg, n) => (step.args[n - 1] === "-c" && /^alias\.[\w-]+=/i.test(arg) ? ["-c", arg] : []));
		const alias = (await ask(folder, ...given, "config", "--get", `alias.${sub}`))?.trim();
		if (!alias) continue;
		opened++;
		const isOwn = !alias.startsWith("!"); // Else it is a line for a shell.
		const { steps: more } = stepsOf(isOwn ? `git ${alias}` : alias.slice(1), "bash", folder);
		const last = more.at(-1);
		if (!last) continue;
		last.pieces.push(...step.pieces.slice(step.pieces.length - rest.length));
		if (isOwn) last.pieces.unshift(...step.pieces.slice(0, step.pieces.length - rest.length - 1));
		last.args = last.pieces.map(({ text }) => text);
		for (const one of more) [one.at, one.drift, one.changed, one.home] = [step.at, step.drift, step.changed, step.home];
		steps.splice(at, 1, ...more);
		const drift = more.map(driftOf).findLast(Boolean);
		for (const later of steps.slice(at + more.length)) later.drift ||= drift ?? "";
		at--; // An alias may stand for another one.
	}
}

/** The yes for all commands of a session: it asks about them as in Bypass then. A turn with words from elsewhere neither has nor gets it. */
const ALL = "commands";

function asCommand(names: string[] | null, { session, host, foreign }: Asker): Need[] {
	const why = "Runs a command";
	if (!foreign && host.allowed(session.id, ALL)) return [];
	if (!names?.length) return [foreign ? { why } : { why,
		again: { keys: [ALL], label: "in this session", until: "session" } }];
	const label = `for ${names.map((name) => `\`${name}\``).join(", ")} in this project`;
	return [{ why, again: { keys: names.map((name) => `command:${name}`), label, until: "project" } }];
}

/** Each reason once. */
function once(needs: Need[]): Need[] {
	const seen = new Set<string>();
	return needs.filter(({ why }) => !seen.has(why) && seen.add(why));
}

/** Files outside the project that it names, so that the user sees them. */
function reads(step: Step, where: Where): Need[] {
	const isSeen = GOES.has(step.name) || DELETERS.has(step.name) || EMPTIERS.has(step.name) || onlyReads(step, where);
	const ofXargs = step.before.some(({ text }) => programName(text) === "xargs") ? step.before.flatMap((piece, at) => {
		const [, text] = /^(?:-[0-9a-zA-Z]*?a|--arg-file(?:=|$))(.*)$/.exec(piece.text) ?? [];
		return text === undefined ? [] : text ? { ...piece, text } : step.before[at + 1] ?? step.first ?? []; // After `-0a` it was taken for the program.
	}) : [];
	// What comes to its input no list of a program's words has.
	const all = [...(isSeen ? [] : step.pieces.filter((_, at) => !isCompared(step, at))), ...step.command.reads, ...ofXargs];
	// `/c del a.txt`, `/e/y`: options.
	const isOption = (text: string) => /^\/[\w?]*(?::|$)|^\/\/\w$/.test(text) || (step.shell !== "bash" && /^(?:\/[\w?]{1,2}(?= |$)|(?:\/\w)+$)/.test(text));
	// A pattern may go through a link, and a `..` up from where one leads.
	const named = all.filter(({ text, stars }) => !NOWHERE.test(text) && (stars || /^(?:~|[a-z]:)?[\\/]|(?:^|[\\/])\.\.(?=[\\/]|$)/i.test(text)) && !isOption(text));
	return named.flatMap((name) => {
		const files = filesOf(name, step);
		// What is too much to list here, or only the shell knows, may go through a link all the same.
		if (!files && !name.open && name.text.length < 1_000) return asksOf(step.at.flatMap((folder) =>
			[...pathsFor(folder, name.text, step.home) ?? [], ...climbs(name.text, step.shell).map((text) => pathOf(folder, text))]), step.shell, where);
		return (files ?? []).flatMap((path) => (isFar(path) ? [] : asksToRead(where, path) ?? []));
	});
}

/** Bash looks at what is before a `..`, too. */
const climbs = (text: string, shell: Shell) =>
	(shell === "bash" ? [...text.matchAll(/(?<=[^\\/.])[\\/]+\.\.(?=[\\/]|$)/g)].map(({ index }) => text.slice(0, index)) : []);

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
			values.push(...climbs(text, step.shell));
			for (const value of values) for (const path of filesOf({ ...piece, text: value }, step) ?? []) paths.add(path);
		}
	}
	return [...paths];
}
