/** Looks at a command before it runs: what it reads, changes, loses and sends out. It prevents mistakes, not attackers. */

import { homedir } from "node:os";
import type { Check, Need, ToolContext } from "../api";
import { asksOf, followPipes, namesOf, onlyReads } from "./again";
import { ask } from "./git";
import { oneLine } from "./args";
import { farPaths, isCompared } from "./far";
import { atOnce, isDevice, isFar, isFolder, isInside, isOwn, isStrange, pathOf, pathsFor, realPath, slashes } from "./files";
import { addressesIn, leavesOf, SOMEWHERE } from "./leaves";
import type { Piece } from "./line";
import { type Bin, goneOf } from "./gone";
import { spread, withValues } from "./listed";
import { foldersOfGit, lossesOf, shownStep, type Copies } from "./losses";
import { notKept } from "./kept";
import { asksForAccounts, asksForSkills, asksToRead, isArbors, isSkill, namesArbors, skillsIn, skillsNamed, withoutSkills, type Where } from "./places";
import { readLine, Unknown, type Known, type Shell } from "./reading";
import { driftOf, filesOf, MOST_WORDS, stepsOf, withStarted, type Step } from "./steps";
import { readUnfolded } from "./unfold";
import { DELETERS, EMPTIERS, GOES, hasLetter, LANGUAGES, lists, LOSING, NOWHERE, ofGit, programName, RUNNERS, SHELLS } from "./words";

export interface Look extends Pick<Check, "inPlan" | "changes" | "to"> {
	needs: Need[];
	copy: string[]; // The files and folders that it may take away or write over: a checkpoint of them has to be made before it runs.
	own?: string[]; // In Bypass, what it deletes and no checkpoint holds: copied one by one before it runs.
	over?: string[]; // There, what it may write over: a checkpoint of them is good to have, and nothing waits for one.
	undo: string[]; // How to get back what git forgets the name of, for the model.
	steps?: { all: Step[]; sure: boolean }; // Its commands, for the privacy filter. Missing: it only does what is known to send nothing.
	keeps?: string; // The folder of the shared skills, when it may change them: all in it has to be copied before, and looked at after.
}

type Asker = Where & Pick<ToolContext, "foreign">;

/** Without this variable, an Arbor started here would take itself for the user's and could ask nothing. */
const HIDES = /ARBOR_SESSION|\benv\s+(?:\S+\s+)*?(?:-|-\w{0,9}i\w{0,9}|--ignore-environment)\s|\benv:[\\/]?\w*\*|-UseNewEnvironment/i;

/** `isLeft`: it is to be left running. `bin`: null when nobody can look at the recycle bin. */
export async function lookAt(given: string, shell: Shell, where: Asker, copies: Copies, isLeft = false, bin: Bin | null = null): Promise<Look> {
	const { folder, asking } = where.session;
	const placed = shell === "bash" ? withPlace(given, where.host.data) : given;
	const line = asking === "bypass" ? withValues(placed, shell) : placed;
	const free: Look = { needs: [], inPlan: true, changes: [], copy: [], undo: [] };
	const disk = { isFolder, isOwn: (path: string) => isOwn(folder, path) };
	let known: Known | null = null;
	let unknown = "";
	for (const read of [shell !== "cmd" && (() => readLine(line, shell, folder, disk)), shell === "bash" && (() => readUnfolded(line, folder, disk))]) {
		try {
			known ??= read ? read() : null;
		} catch (error) {
			if (!(error instanceof Unknown)) throw error;
			unknown ||= error.message;
		}
	}
	if (known && (known.does === "reads" || !atOnce(() => known?.paths.some((path) => !isFar(path) && isSkill(where, path))))) {
		const { paths } = known;
		const reads = [...atOnce(() => asksOf(paths, shell, where)), ...beyondOf(stepsOf(line, shell, folder).steps, [], where)];
		if (known.does === "reads") return { ...free, needs: once(reads) };
		const { steps } = stepsOf(line, shell, folder);
		followPipes(steps, where);
		return { ...free, changes: undefined, needs: once([...asCommand(namesOf(steps, where), where), ...reads]) };
	}
	const { steps, sure, words } = stepsOf(line, shell, folder);
	const inPlan = `Plan mode runs only commands that are known to change nothing, and ${unknown || "this one"} isn't. Look with the other tools, or put it into the plan.`;
	if (words > MOST_WORDS && asking !== "bypass") {
		const why = `The command has ${words.toLocaleString("en-US")} words, more than Arbor looks through`;
		return { needs: [{ why, always: true }], inPlan, copy: [folder], undo: [], steps: { all: steps.flatMap(withStarted), sure: false } };
	}
	await openAliases(steps);
	followPipes(steps, where);
	const paths = atOnce(() => pathsIn(steps));
	const needs: Need[] = [];
	const messages = steps.filter(({ name }) => name === "git" || name === "gh")
		.flatMap(({ args }) => args.filter((_, at) => /^(?:-[a-z]*m|--(?:message|body|title))$/.test(args[at - 1] ?? "")));
	const { data } = where.host;
	const isNamed = namesArbors(line, messages, data);
	const near = [...paths, ...(isNamed ? skillsNamed(line, data) : [])];
	const skills = atOnce(() => near.filter((path) => !isFar(path) && isSkill(where, path)));
	const signIns = atOnce(() => asksForAccounts(where, near.filter((path) => !isFar(path)), line));
	needs.push(...signIns);
	const own = atOnce(() => near.find((path) => !isFar(path) && isArbors(where, path) && !isSkill(where, path)));
	const bare = (text: string) => withoutSkills(text, data);
	let keeps: string | undefined;
	if (!own && !namesArbors(bare(line), messages.map(bare), data)) {
		if (skills.length || isNamed) {
			const trouble = unkept(steps, line, bare(line), sure, isLeft, where) ?? notKept(skillsIn(where), skills);
			if (trouble === null) keeps = skillsIn(where);
			needs.push(asksForSkills(where, "", trouble ?? ""));
		}
	} else needs.push({ why: `Names one of Arbor's own files, which decide what is allowed: ${own ?? data}`, always: true, beyond: true });
	if (asking === "bypass") {
		const started = steps.flatMap(withStarted);
		const gone = await goneOf(line, started, sure && words <= MOST_WORDS, where, copies, bin, (path) => keeps !== undefined && isSkill(where, path));
		const [over, { to }] = [await lossesOf(started, line, where, keeps ? besides(copies, where) : copies), await leavesOf(started, where)];
		const isElse = (path: string) => !gone.held.includes(path) && !gone.own.includes(path) && (!keeps || isFar(path) || !isSkill(where, path));
		return { needs: [...signIns, ...gone.needs], inPlan, copy: gone.held, own: gone.own, over: over.copy.filter(isElse), undo: [...gone.undo, ...over.undo], keeps, steps: { all: started, sure: sure && words <= MOST_WORDS }, ...(to.length ? { to } : {}) };
	}
	if (/\barbor\b/i.test(line) && HIDES.test(line)) needs.push({ why: "Starts another Arbor that doesn't know it was started by a session", always: true });
	const home = realPath(folder);
	// A link may lead there, too.
	const linked = atOnce(() => paths.filter((path) => !isDevice(path) && (!isFar(path) || isInside(home, path)) && isStrange(path, home)));
	const far = [...farPaths(steps), ...linked].map((path) => oneLine(path, 80));
	const rest = far.length > 3 ? ` and ${far.length - 3} more` : "";
	if (far.length) needs.push({ why: `Reaches for another computer, which may be told who the user is: ${far.slice(0, 3).join(", ")}${rest}`, always: true, beyond: true });
	const started = steps.flatMap(withStarted);
	const losses = await lossesOf(started, line, where, keeps ? besides(copies, where) : copies);
	const { needs: leaving, to } = await leavesOf(started, where);
	needs.push(...losses.needs, ...leaving, ...beyondOf(started, to, where));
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
	return { needs: once(needs), inPlan, copy, undo: losses.undo, keeps, steps: { all: started, sure }, ...(to.length ? { to } : {}) };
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

/** `S=~/.arbor/skills/hats; echo x > $S/SKILL.md`: a name that a line begins with, and gives a place in the skills once, stands for that. */
function withPlace(line: string, data: string): string {
	const [all, name, quote, value] = /^\s*(\w+)=(["']?)([^\s"'`;&|()<>]+)\2[ \t]*(?:;|&&|\n)/.exec(line) ?? [];
	if (!all || (quote && value.startsWith("~")) || !namesArbors(value, [], data) || namesArbors(withoutSkills(value, data), [], data)) return line;
	const rest = line.slice(all.length);
	const place = value.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/)/, () => slashes(homedir()));
	if (/[$\s]/.test(place) || new RegExp(`\\b${name}\\+?=|\\b(?:read|for|unset)\\b[^;\\n]*\\b${name}\\b`).test(rest)) return line;
	return all + rest.replace(new RegExp(`\\$(?:\\{${name}\\}|${name}(?!\\w))`, "g"), () => place);
}

/** In code that names the skills: a way up from there, a link, or a file by the name of one that says what is allowed. */
const STRAYS = /(?<![.\w])\.\.(?=[\\/"'\s;)]|$)|\.parents?\b(?!\.mkdir)|(?<!(?:mkdir|makedirs)\w*\(\s*(?:\w+\.)*)\bdirname\b|\bln\s|mklink|symlink|junction|\b(?:settings|allowed|providers|projects|models|servers|mcp|hooks)[\w-]*\.json\b|\bvault\.db\b/i;
/** Why nobody can say that a line, which names the shared skills, changes nothing else of Arbor's and is through at its end. `rest`: it without their names. */
function unkept(steps: Step[], line: string, rest: string, sure: boolean, isLeft: boolean, where: Where): string | null {
	const isBash = steps[0]?.shell === "bash";
	if (isLeft || (isBash ? /(?<![&<>|])&(?![&>])/ : /&\s*$/).test(line) || /\b(?:nohup|setsid|disown|coproc|start-process|saps|start-job|start-threadjob)\b/i.test(line)) return "it is left running";
	const wordsOf = ({ first, pieces, before, command }: Step) => [...first ? [first] : [], ...pieces, ...before, ...command.reads, ...command.writes.map(({ name }) => name)];
	const isUnread = !sure || steps.some((step) => !step.at.length || wordsOf(step).some((word) => word.open && !filesOf(word, step)));
	if (STRAYS.test(rest) && (isUnread || steps.some((step) => step.command.calls.length > 0 || (!step.inner && [SHELLS, LANGUAGES, RUNNERS].some((names) => names.has(step.name)))
		|| (step.first && (step.shell === "cmd" || /[\\/]/.test(step.first.text)) && atOnce(() => filesOf(step.first as Piece, step)?.some((path) => !isFar(path) && isSkill(where, path))))))) return "it isn't sure that it changes nothing else of Arbor's";
	const isLink = ({ name, args }: Step) => /^(?:ln|link|mklink|subst|new-psdrive|ndr|mount)$/.test(name) || (/^(?:new-item|ni)$/.test(name) && args.some((arg) => /link|junction/i.test(arg)))
		|| (name === "cp" && (hasLetter(args, "l") || hasLetter(args, "s") || args.some((arg) => /^--(?:symbolic-)?link/.test(arg))));
	return steps.some(isLink) ? "it makes a link" : null;
}

/** What only Secure looks at: an address in the line, the folder that it works in, an Arbor of its own. */
function beyondOf(steps: Step[], to: string[], where: Where): Need[] {
	if (where.session.asking !== "secure") return [];
	const places = [...to.filter((place) => place !== SOMEWHERE), ...addressesIn(steps)];
	const folders = atOnce(() => steps.flatMap(({ at }) => at).flatMap((folder) => asksToRead(where, folder) ?? []));
	return [...folders, ...places.map((place): Need => ({ why: `Names an address: ${place}`, beyond: true })),
		...(steps.some(({ name }) => name === "arbor") ? [{ why: "Starts another Arbor, which isn't in Secure", beyond: true as const }] : [])];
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
	const isStrict = foreign || session.asking === "secure"; // There each of them asks: nobody can say how far it reaches.
	if (!isStrict && host.allowed(session.id, ALL)) return [];
	if (!names?.length) return [isStrict ? { why } : { why,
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
	const isSecure = where.session.asking === "secure"; // There also what it would make or lose elsewhere, but not what `sed` looks for.
	const isSeen = (!isSecure && (GOES.has(step.name) || DELETERS.has(step.name) || EMPTIERS.has(step.name))) || onlyReads(step, where);
	const looksFor = isSecure && lists.PATTERNS.has(step.name) ? step.pieces.find(({ text }) => !text.startsWith("-")) : null;
	const ofXargs = step.before.some(({ text }) => programName(text) === "xargs") ? step.before.flatMap((piece, at) => {
		const [, text] = /^(?:-[0-9a-zA-Z]*?a|--arg-file(?:=|$))(.*)$/.exec(piece.text) ?? [];
		return text === undefined ? [] : text ? { ...piece, text } : step.before[at + 1] ?? step.first ?? []; // After `-0a` it was taken for the program.
	}) : [];
	// What comes to its input no list of a program's words has.
	const all = [...(isSeen ? [] : step.pieces.filter((piece, at) => piece !== looksFor && !isCompared(step, at))), ...step.command.reads, ...ofXargs,
		...(isSecure ? step.command.writes.map(({ name }) => name) : [])].map((piece) => (isSecure ? { ...piece, text: piece.text.replace(/^--?[\w-]+[=:](?=[~.\\/]|[a-z]:)/i, "") } : piece));
	// `/c del a.txt`, `/e/y`: options.
	const isOption = (text: string) => /^\/[\w?]*(?::|$)|^\/\/\w$/.test(text) || (step.shell !== "bash" && /^(?:\/[\w?]{1,2}(?= |$)|(?:\/\w)+$)/.test(text));
	// A pattern may go through a link, and a `..` up from where one leads.
	const named = all.flatMap((piece) => spread(piece, step.shell)).filter(({ text, stars }) => !NOWHERE.test(text) && (stars || (isSecure && text === "~") || /^(?:~|[a-z]:)?[\\/]|(?:^|[\\/])\.\.(?=[\\/]|$)/i.test(text)) && !isOption(text));
	return named.flatMap((name) => {
		// A pattern shows what is in the folder it begins in, whatever the program does with the names, and also when nothing fits now.
		const from = name.stars ? /^(?:[\\/]{2}\?[\\/])?[^*?[]*(?=[\\/])/.exec(name.text)?.[0] : undefined;
		const folders = from !== undefined ? filesOf({ ...name, text: `${from}/`, stars: false }, step) ?? [] : [];
		const asked = folders.flatMap((path) => (isFar(path) ? [] : asksToRead(where, path) ?? []));
		if (asked.length) return asked;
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
