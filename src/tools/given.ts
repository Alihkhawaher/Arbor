/** Who gives a file to a program that hands its input on to another computer, and which computer that is. */

import { hasLetter, lists, NOWHERE, programName, set } from "./words";
import type { Command, Piece } from "./line";
import type { Step } from "./steps";

export const isOpen = (place: string) => /[$%`]/.test(place);
export const hostOf = (name: string) => name.replace(/^[a-z]+:\/\//i, "").split(/[:/]/)[0].replace(/^.*@/, "").toLowerCase();
export function isThisComputer(server: string): boolean {
	const name = server.slice(server.lastIndexOf("@") + 1).toLowerCase();
	return /^(?:localhost|[^:]*\.localhost|127\.[\d.]+|0\.0\.0\.0|\[?::1\]?)(?::\d+)?$/.test(name);
}

// ---- What was read

type Test = (step: Step) => boolean;
export const isReading: Test = ({ name, args, command: { calls, texts, given } }) =>
	calls.some((call) => /read|getenv/.test(call)) || (name !== "" && !lists.MAKES.has(name) && !(name === "jq" && hasLetter(args, "n")) && !((texts.length || given.length) && !args.length));

/** What gives a file's content. In a header stands rather a token by a program that is there for it: `$(gh auth token)`. */
export const givesFile: Test = (step) => isReading(step) && (step.name === "" || [lists.FILES, lists.FETCHES, lists.PATTERNS].some((names) => names.has(step.name)));
/** The same, but no list of names: `ls | while read ...` is no file that goes out. */
const givesContent: Test = (step) => isReading(step) && /^(?:cat|tac|nl|head|tail|type|gc|get-content|base64|xxd|zcat|gunzip)$/.test(step.name);

/** Whether a step stands in the words or the texts of another one. */
function isIn(one: Step, outer: Step): boolean {
	for (let command: Command | undefined = one.command; command; command = command.in) if (command.in === outer.command) return true;
	return one.by !== null && isIn(one.by, outer);
}

/** Whether a word gives away what a command in the same line gives: `$(cat a)`, `(gc a)`, or a variable with that in it. */
export function isRead(steps: Step[], at: number, text: string, isReading: Test): boolean {
	const { depth } = steps[at].command;
	const within = (at: number) => {
		for (let n = at - 1; n >= 0 && steps[n].command.depth > depth; n--) if (isReading(steps[n]) && isIn(steps[n], steps[at])) return true;
		return false;
	};
	if (/\(\)|@\{\}/.test(text) && within(at)) return true;
	return [...text.matchAll(/\$\{?(\w+)/g)].some(([, name]) => steps.slice(0, at).some((step, n) =>
		(step.command.sets.toLowerCase() === `$${name}`.toLowerCase() && (isReading(step) || within(n)))
			|| (step.before.some((word) => word.open && word.text.startsWith(`${name}=`)) && within(n))));
}
const someRead = (steps: Step[], at: number, pieces: Piece[], isReading: Test) => pieces.some(({ open, text }) => open && isRead(steps, at, text, isReading));

const wordOf = ({ command }: Step) => command.words[0]?.text ?? "";
/** Whether what this command writes was read: `cat a`, `echo "$(cat a)"`, a here-document with that in it, and PowerShell's `$x` alone. */
export function givesRead(steps: Step[], at: number): boolean {
	const step = steps[at];
	return (isReading(step) && step.name !== "yes" && wordOf(step) !== "for") || someRead(steps, at, step.command.given, givesFile)
		|| someRead(steps, at, step.command.value && step.first ? [step.first, ...step.pieces] : step.pieces, isReading);
}

/** The step before the `|` that a step has before it, the last one in brackets. */
const beforePipe = (steps: Step[], at: number) => (steps[at].command.before === "|" ? steps.findLastIndex((one, k) => k < at && !isIn(one, steps[at])) : -1);
/** Whether what comes through a `|` was read, by any part before it: `cat a | gzip | ssh ...`, `(cat a; ls) | ssh ...`. */
function isPiped(steps: Step[], at: number): boolean {
	for (let n = at, last = beforePipe(steps, n); last >= 0; n = last, last = beforePipe(steps, n)) {
		const { pipe } = steps[n].command;
		// Where a loop or a `{` began isn't known here.
		const from = /^(?:\}|done|fi|esac)$/.test(wordOf(steps[last])) ? 0
			: steps[last].command.depth > pipe ? steps.findLastIndex(({ command }, k) => k < last && command.depth <= pipe) + 1 : last;
		for (let k = from; k <= last; k++) if (givesRead(steps, k)) return true;
	}
	return false;
}

const isXargs = ({ before }: Step) => before.some(({ text }) => programName(text) === "xargs"); // It gets the input, and makes words of it.
const hasFile = ({ command }: Step) => command.reads.some(({ text }) => !NOWHERE.test(text));
/** Whether a file comes to its input. */
const isGiven = (steps: Step[], at: number): boolean => !isXargs(steps[at]) && (hasFile(steps[at]) || (steps[at].command.fromInner === true && isRead(steps, at, "()", isReading))
	|| someRead(steps, at, steps[at].command.given, givesFile) || isPiped(steps, at));

/** The same from further out: `cat a | bash -c 'ssh host cat'`, `cat a | tee >(ssh host cat)`, `(cd b; ssh host cat) < a`. */
function isGivenOutside(steps: Step[], at: number): boolean {
	const { command, by } = steps[at];
	const { before, reads, given, texts, fromInner, from, in: around } = command;
	if (before === "|" || reads.length || given.length || texts.length || fromInner) return false;
	const tee = steps.findIndex(({ command }) => command === from);
	if (tee >= 0) return isGiven(steps, tee) || (steps[tee].name !== "tee" && givesRead(steps, tee));
	if (around && !around.words.length && around.reads.some(({ text }) => !NOWHERE.test(text))) return true;
	const outer = by && !by.command.texts.length ? steps.indexOf(by) : -1; // In a text the code itself came by the input.
	return outer >= 0 && (isGiven(steps, outer) || isGivenOutside(steps, outer));
}

/** Whether a file's content comes through the `|` before it. */
function isContent(steps: Step[], at: number): boolean {
	for (let n = beforePipe(steps, at); n >= 0; n = beforePipe(steps, n)) if (givesContent(steps[n])) return true;
	return false;
}

/** What `xargs` puts the lines in place of; null: it adds them at the end. */
function placeOfXargs({ before }: Step): string | null {
	const words = before.map(({ text }) => text);
	const at = words.findIndex((word) => /^(?:-I|-i|--replace)/.test(word));
	const [, option, own] = /^(-I|-i|--replace)=?(.*)$/.exec(words[at] ?? "") ?? [];
	return option ? own || (option === "-I" ? words[at + 1] ?? "" : "{}") : null;
}

/** Whether these words get a file's lines one by one: `xargs ssh host echo`, `while read l; do ssh host "echo $l"; done`, `% { ssh host "echo $_" }`. */
function isFilled(steps: Step[], at: number, words: Piece[]): boolean {
	const step = steps[at];
	if (isXargs(step)) {
		const place = placeOfXargs(step);
		return (place === null || words.some(({ text }) => text.includes(place))) && (hasFile(step) || step.before.some(({ text }) => /^(?:-a|--arg-file)/.test(text)) || isContent(steps, at));
	}
	const uses = (names: string[]) => words.some(({ open, text }) => open && [...text.matchAll(/\$\{?(\w+)/g)].some(([, name]) => names.includes(name.toLowerCase())));
	if (step.shell === "powershell") {
		const around = steps.findIndex(({ command }, k) => k > at && command.depth < step.command.depth);
		return around > 0 && /^(?:foreach-object|foreach|%)$/.test(steps[around].name) && uses(["_", "psitem"]) && isContent(steps, around);
	}
	const loop = steps.findLastIndex(({ name }, k) => k < at && name === "read" && /^(?:while|until)$/.test(wordOf(steps[k])));
	if (loop < 0 || !uses([...steps[loop].args.filter((arg) => /^\w+$/.test(arg)).map((name) => name.toLowerCase()), "reply"])) return false;
	const end = steps.findIndex((one, k) => k > loop && wordOf(one) === "done" && one.command.depth === steps[loop].command.depth);
	if (end >= 0 && end < at) return false;
	return isContent(steps, loop) || (end >= 0 && (hasFile(steps[end]) || (steps[end].command.fromInner === true && isRead(steps, end, "()", givesContent))));
}

// ---- To where

/** The options that take a value, by their letters. */
const VALUED: Record<string, string> = {
	ssh: "BbcDEeFIiJLlmOopPQRSWw", autossh: "BbcDEeFIiJLlMmOopPQRSWw", nc: "eIiOPpqsTVwXx", scp: "cDFiJloPSX", sftp: "BbcDFiJloPRSsX", rsync: "BefMT",
};
/** PuTTY's are whole words. */
const OF_PUTTY = set("-P -l -i -pw -pwfile -load -proxycmd -hostkey -m -D -L -R -nc -sercfg -sessionlog");
interface Options { flags: string; said: [option: string, value: string][] }

/** Reads options from there on. Gives where the first other word is. */
function readOptions(args: string[], at: number, kind: string, { flags, said }: Options): [at: number, flags: string] {
	for (; /^-./.test(args[at] ?? ""); at++) {
		if (/^(?:plink|pscp|psftp)$/.test(kind)) {
			if (OF_PUTTY.has(args[at])) said.push([args[at].slice(1), args[++at] ?? ""]);
			continue;
		}
		const [, letters, letter, rest] = new RegExp(`^-(?!-)([^${VALUED[kind]}]*)([${VALUED[kind]}]?)(.*)$`, "s").exec(args[at]) ?? [];
		flags += letters ?? (args[at] === "--listen" ? "l" : "");
		if (letter) said.push([letter, rest || (args[++at] ?? "")]);
	}
	return [at, flags];
}

/** The computer behind this name. An option may name another one, or a way there. Null: a file or a program says it. Undefined: this computer. */
function behind(server: string, said: Options["said"]): string | null | undefined {
	let [host, way] = [hostOf(server), ""];
	const seen = new Set<string>(); // Of two the first counts.
	for (const [option, value] of said) {
		const [, key, rest] = (option === "o" ? /^\s*(\w+)(?:\s*=\s*|\s+)(.*?)\s*$/s.exec(value) : null) ?? ["", ({ F: "file", load: "file", proxycmd: "proxycommand", J: "proxyjump" } as Record<string, string>)[option] ?? "", value];
		const name = key.toLowerCase();
		if (seen.has(name) || rest === "none") continue;
		seen.add(name);
		if ((name === "file" && !NOWHERE.test(rest)) || name === "proxycommand") return null;
		if (name === "hostname" && !isThisComputer(rest)) host = isOpen(rest.replaceAll("%h", "")) ? rest : hostOf(rest.replaceAll("%h", host));
		if (name === "proxyjump") way = ` by way of ${rest.split(",").map(hostOf).join(", ")}`;
	}
	return !way && isThisComputer(host) ? undefined : host + way;
}

/** Where `scp`, `sftp` or `rsync` goes with this name. */
export function placeBy(program: string, args: string[], server: string): string | null | undefined {
	const options: Options = { flags: "", said: [] };
	for (let at = 0; at < args.length; at++) [at] = readOptions(args, at, program, options);
	if (program !== "rsync") return behind(server, options.said);
	// `-e "ssh -p 22"`.
	const own = options.said.find(([option]) => option === "e")?.[1] ?? args.flatMap((arg, n) => (arg === "--rsh" ? args[n + 1] ?? "" : arg.startsWith("--rsh=") ? arg.slice(6) : []))[0] ?? "";
	const words = [...own.matchAll(/(?:'[^']*'|"[^"]*"|[^\s'"])+/g)].map(([word]) => word.replace(/['"]/g, ""));
	const ssh: Options = { flags: "", said: [] };
	if (programName(words[0] ?? "") === "ssh") readOptions(words, 1, "ssh", ssh);
	return behind(server, ssh.said);
}

/** Others that hand their input on, with the word that says to where. */
const OTHERS: Record<string, (args: string[]) => string | undefined> = {
	telnet: (args) => args.find((arg) => !arg.startsWith("-")),
	openssl: (args) => (args[0] === "s_client" ? args[args.indexOf("-connect") + 1 || args.length] : undefined),
	socat: (args) => args.map((arg) => /^(?:tcp|udp|ssl|openssl|sctp)(?!\w*-l)[\w-]*:([^:,]+)/i.exec(arg)?.[1]).find((host) => host !== undefined),
	mail: (args) => args.findLast((arg) => /^[^-].*@/.test(arg)),
};
OTHERS.mailx = OTHERS.mail;

/** `wsl ssh host`: the program that is started there. */
const OF_WSL = set("-d --distribution -u --user --cd --shell-type");
function inWsl({ name, args, pieces }: Pick<Step, "name" | "args" | "pieces">) {
	const at = name === "wsl" ? args.findIndex((arg, n) => !arg.startsWith("-") && !OF_WSL.has(args[n - 1] ?? "")) : -1;
	return at < 0 ? { name, args, pieces } : { name: programName(args[at]), args: args.slice(at + 1), pieces: pieces.slice(at + 1) };
}

/** The computer that `ssh`, `nc` or their kin give a file to: from the input, or with `ssh` in the words of the command there. Null: only the
 * shell knows. Undefined when they give none. `isAny`: also what is no file, such as a script in the line. */
export function givenTo(steps: Step[], at: number, isAny = false): string | null | undefined {
	const step = steps[at];
	const { name, args, pieces } = inWsl(step);
	const { command } = step;
	const isSsh = /^(?:ssh|autossh|plink)$/.test(name);
	const isNc = /^(?:nc|ncat|netcat)$/.test(name);
	if (!isSsh && !isNc && !Object.hasOwn(OTHERS, name)) return undefined;
	const options: Options = { flags: "", said: [] };
	let server = isSsh || isNc ? undefined : OTHERS[name](args);
	let words: Piece[] = [];
	if (isSsh || isNc) {
		const kind = isNc ? "nc" : name;
		let next: number;
		[next, options.flags] = readOptions(args, 0, kind, options);
		server = args[next] ?? options.said.find(([option]) => option === "load")?.[1];
		// Before the command there may be more of them.
		if (isSsh) {
			[next, options.flags] = readOptions(args, next + 1, kind, options);
			words = pieces.slice(next);
		}
	}
	const { flags, said } = options;
	const takesNone = isXargs(step) || (isSsh && flags.includes("n"));
	const isKnown = server !== undefined && !isOpen(server) && !(isXargs(step) && server.includes(placeOfXargs(step) ?? "\0"));
	const isFurther = (!takesNone && isGivenOutside(steps, at)) || (isSsh && isFilled(steps, at, words));
	const isSaid = isAny && (isFurther || (!takesNone && !command.reads.some(({ text }) => NOWHERE.test(text)) && (command.before === "|" || command.texts.length > 0 || command.fed)));
	const isFile = name === "socat" && args.some((arg) => /^(?:file|g?open):/i.test(arg));
	// A list of computers that a loop goes through is no file for one of them.
	if (!isFile && !(!takesNone && isGiven(steps, at)) && !(isFurther && isKnown) && !isSaid && !(isSsh && someRead(steps, at, words, givesFile))) return undefined;
	if (isNc && /[lUz]/.test(flags)) return flags.includes("l") ? "whoever connects to this computer" : undefined;
	if (server === undefined) return undefined;
	if (!isKnown) return null;
	return /^mailx?$/.test(name) ? server.toLowerCase() : isSsh ? behind(server, said) : isThisComputer(server) ? undefined : hostOf(server);
}

/** PowerShell's own that send a file. */
export function byCmdlet(steps: Step[], at: number): string | null | undefined {
	const { name, args, pieces } = steps[at];
	const of = (option: RegExp): string | undefined => args[args.findIndex((arg) => option.test(arg)) + 1 || args.length];
	const to = (server: string | undefined) => (server === undefined || isOpen(server) ? null : isThisComputer(server) ? undefined : hostOf(server));
	switch (name) {
		case "copy-item": case "copy": case "cp": case "cpi": return of(/^-tos/i) === undefined ? undefined : null;
		case "send-mailmessage": return of(/^-a/i) !== undefined || someRead(steps, at, pieces, givesFile) ? to(of(/^-sm/i)) : undefined;
		case "start-bitstransfer": return /^upload/i.test(of(/^-tr/i) ?? "") ? to(of(/^-des/i)) : undefined;
		case "invoke-command": case "icm": {
			const server = of(/^-(?:com\w*|cn|ho\w*)$/i);
			return server === undefined || of(/^-f/i) === undefined ? undefined : to(server);
		}
		default: return undefined;
	}
}
