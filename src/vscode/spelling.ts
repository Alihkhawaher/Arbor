/** The spelling in the message box, by the checker that comes with Windows: `files/spelling.cs`, asked line by line, tells how. */

import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Spelling } from "../api";

/** One program that answers in the order it is asked. */
export interface Helper { languages: string[]; ask(...parts: string[]): Promise<string[]>; end(): void }

const SCRIPTS = [/\p{Script=Latin}/u, /\p{Script=Arabic}/u, /\p{Script=Cyrillic}/u, /\p{Script=Greek}/u, /\p{Script=Hebrew}/u];
const scriptOf = (text: string) => SCRIPTS.findIndex((script) => script.test(text));
/** Nothing else gets into a line of questions. */
const WORD = /^[\p{L}\p{M}'’]{1,64}$/u;

/** `gone`: it ended, by itself too. */
export function startHelper(file: string, gone: () => void): Promise<Helper> {
	// PowerShell 7 gives its own modules along, and Windows' own PowerShell can't load them.
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
	// Its list of modules would land in the folder it is started in, where it finds no profile of the user's.
	env.PSModuleAnalysisCachePath = "nul";
	const code = `Add-Type -Path '${file.replaceAll("'", "''")}'; [ArborSpelling]::Run()`;
	const program = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
	const child = spawn(program, ["-NoProfile", "-NonInteractive", "-Command", code], { env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
	const waiting: { done(parts: string[]): void; fail(error: Error): void }[] = [];
	const answer = () => new Promise<string[]>((done, fail) => waiting.push({ done, fail }));
	const end = () => {
		for (const { fail } of waiting.splice(0)) fail(new Error("Windows' spelling checker doesn't answer."));
		gone();
	};
	child.on("error", end).on("close", end);
	child.stdin.on("error", () => {});
	createInterface(child.stdout).on("line", (line) => {
		const one = waiting.shift();
		if (line.startsWith("!")) one?.fail(new Error(`Windows' spelling checker: ${line.slice(1)}`));
		else one?.done(line ? line.split("\t") : []);
	});
	return answer().then((languages) => ({
		languages, end: () => void child.stdin.end(),
		ask: (...parts) => (child.stdin.write(`${parts.join("\t")}\n`), answer()),
	}));
}

/** `rest`: no page is open, so its program ends until a word is asked for again. */
export function openSpelling(file: string, start: typeof startHelper | null = process.platform === "win32" ? startHelper : null): Spelling & { rest(): void } {
	let helper: Promise<Helper> | undefined;
	let can = Boolean(start);
	const ignored = new Set<string>();
	const reach = (): Promise<Helper> => {
		if (helper) return helper;
		const own: Promise<Helper> = start!(file, () => helper === own && (helper = undefined));
		// One that never began won't begin the next time: a policy of the computer forbids it.
		own.catch(() => (can = false));
		return (helper = own);
	};
	/** English words in an Arabic text are English: each goes to the first of the user's languages with its letters. */
	const languageOf = (word: string, { languages }: Helper) =>
		languages.find((tag) => scriptOf(new Intl.DisplayNames([tag], { type: "language" }).of(tag) ?? "") === scriptOf(word));
	const ask = async (what: string, word: string) => {
		const from = can && WORD.test(word) && (await reach());
		const language = from && scriptOf(word) >= 0 && languageOf(word, from);
		return language ? from.ask(what, language, word) : [];
	};
	return {
		async misspelled(words) {
			const from = can && (await reach().catch(() => null));
			if (!from) return null;
			const asked = new Map<string, string[]>();
			for (const word of words) {
				const language = WORD.test(word) && !ignored.has(word) && scriptOf(word) >= 0 && languageOf(word, from);
				if (language) asked.set(language, [...(asked.get(language) ?? []), word]);
			}
			return (await Promise.all([...asked].map(([language, words]) => from.ask("wrong", language, ...words)))).flat();
		},
		meant: (word) => ask("meant", word),
		async spellsRight(word, lasts) {
			if (lasts) await ask("add", word);
			else ignored.add(word);
		},
		rest: () => void helper?.then(({ end }) => end(), () => {}),
	};
}
