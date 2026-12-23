/**
 * The words of a command line, with what stands in quotes as it is, and the code that is handed to another program in
 * them: `cmd /c "…"`, `bash -c '…'`, `iex "…"`.
 */

export type Reading = "posix" | "powershell";
/** How the shell that runs a command reads it. */
export type CommandReading = Reading | "cmd";

/** One command of a line: what stands between two of `;`, `|`, `&` and brackets. */
export interface CommandPart {
	words: string[];
	/** The files whose content `>` replaces. */
	into: string[];
	/** The files `>>` adds to. */
	addsTo: string[];
	/** What the one before it writes is its input. */
	piped: boolean;
	/** So is a file, or a text after `<<<`. */
	fed?: true;
	/** It stands after a bracket that closes, so its words belong to what was before that. */
	follows?: true;
	/** It stands after a block of PowerShell. */
	afterBlock?: true;
	/** PowerShell gives it on as it is: it begins with a text in quotes, and no `&` calls that. */
	isText?: true;
	/** Such a text is what it gives a variable, a key or a caller: `$x = "a"`, `return "a"`. */
	setsText?: true;
	/** PowerShell runs what its first word says: `& $program`. */
	called?: true;
}

/** What a command hands on to be run. */
export type HandedOnCode =
	/** And how the one that runs it reads it. */
	| { kind: "shell"; code: string; reading: CommandReading }
	/** Of a language: to be looked through for what writes. */
	| { kind: "language"; program: string }
	/** Nobody can tell before it runs. */
	| { kind: "unseen"; how: string };

const HEREDOC = /(?:^|[^<])<<-?\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_./-]+))/;
const WRAPPERS = new Set(
	"sudo doas env command builtin nohup time nice stdbuf timeout xargs".split(
		" ",
	),
);
const RESERVED = new Set(
	"if then else elif fi while until do done for case esac ! { }".split(" "),
);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const SHELLS = new Set("bash sh zsh dash ksh ash fish".split(" "));
const LANGUAGES = new Set(
	"py node nodejs deno bun ruby perl php awk gawk nawk mawk osascript".split(
		" ",
	),
);

/** Basename, lowercased, quotes and a trailing .exe stripped. */
export function programName(word: string): string {
	const base = word.replace(/["']/g, "").split(/[/\\]/).pop() ?? word;
	return base.toLowerCase().replace(/\.exe$/, "");
}

/** Without what may stand before the program: assignments, `if`, `sudo`, `xargs -n1`. */
export function unwrapped(words: readonly string[]): readonly string[] {
	let at = 0;
	while (
		at < words.length &&
		(ASSIGNMENT.test(words[at]) || RESERVED.has(words[at]))
	) {
		at += 1;
	}
	while (at < words.length && WRAPPERS.has(programName(words[at]))) {
		at += 1;
		while (
			at < words.length &&
			(words[at].startsWith("-") ||
				words[at] === "{}" ||
				ASSIGNMENT.test(words[at]) ||
				/^\d+[smhd]?$/.test(words[at]))
		) {
			at += 1;
		}
	}
	return words.slice(at);
}

/** The command without the texts of its here-documents, and those. */
export function splitHeredocs(command: string): {
	command: string;
	texts: string[];
} {
	const kept: string[] = [];
	const texts: string[] = [];
	let until: string | undefined;
	let text: string[] = [];
	for (const line of command.split("\n")) {
		if (until === undefined) {
			kept.push(line);
			const found = line.match(HEREDOC);
			until = found?.[1] ?? found?.[2] ?? found?.[3];
			text = [];
		} else if (line.replace(/^\t+/, "").replace(/\r$/, "") === until) {
			texts.push(text.join("\n"));
			until = undefined;
		} else {
			text.push(line);
		}
	}
	if (until !== undefined) {
		texts.push(text.join("\n"));
	}
	return { command: kept.join("\n"), texts: texts.filter(Boolean) };
}

/** The parts of a command, and the commands within its double quotes (`"$(rm x)"`). */
export function readCommand(
	command: string,
	reading: Reading,
): { parts: CommandPart[]; inner: string[] } {
	const powershell = reading === "powershell";
	const parts: CommandPart[] = [];
	const inner: string[] = [];
	let part: CommandPart = { words: [], into: [], addsTo: [], piped: false };
	let word: string | undefined;
	// What the next word is, when it is not a word of the command: the file after `>` or `>>`, or another target.
	let target: "replaced" | "added" | "other" | undefined;
	let at = 0;
	// Of each open bracket: whether it stands within a command.
	const brackets: boolean[] = [];

	const push = (text: string) => {
		word = (word ?? "") + text;
	};
	/** A text in quotes begins. */
	const beginText = () => {
		if (!powershell || part.called || target !== undefined) {
			return;
		}
		const [first, second] = part.words;
		if (word === undefined && first === undefined) {
			part.isText = true;
		} else if (
			word === undefined
				? part.words.length === 1
					? /=$|^return$/i.test(first)
					: part.words.length === 2 && /^\+?=$/.test(second)
				: first === undefined && word.endsWith("=")
		) {
			part.setsText = true;
		}
	};
	const endWord = () => {
		if (word === undefined) {
			return;
		}
		if (target === "replaced") {
			part.into.push(word);
		} else if (target === "added") {
			part.addsTo.push(word);
		} else if (target === undefined) {
			part.words.push(word);
		}
		word = undefined;
		target = undefined;
	};
	const endPart = (pipe: boolean) => {
		endWord();
		target = undefined;
		if (part.words.length + part.into.length + part.addsTo.length > 0) {
			parts.push(part);
		}
		part = { words: [], into: [], addsTo: [], piped: pipe };
	};
	const char = (index: number) => command[index] ?? "";

	while (at < command.length) {
		const c = command[at];
		at += 1;
		if (c === (powershell ? "`" : "\\")) {
			// Before a line's end: the line goes on.
			if (char(at) !== "\n") {
				push(char(at));
			}
			at += 1;
		} else if (
			c === "@" &&
			powershell &&
			(char(at) === '"' || char(at) === "'") &&
			(char(at + 1) === "\r" || char(at + 1) === "\n")
		) {
			const end = command.indexOf(`\n${char(at)}@`, at + 1);
			const text = command.slice(at + 1, end === -1 ? undefined : end);
			beginText();
			push(text);
			// PowerShell runs what is in `$( )` there too.
			let code = char(at) === '"' ? text.indexOf("$(") : -1;
			while (code !== -1) {
				const run = inBrackets(text, code + 2, "`");
				inner.push(run);
				code = text.indexOf("$(", code + 2 + run.length);
			}
			at = end === -1 ? command.length : end + 3;
		} else if (c === "'") {
			beginText();
			push("");
			while (at < command.length) {
				if (command[at] === "'") {
					if (!(powershell && char(at + 1) === "'")) {
						break;
					}
					at += 1;
				}
				push(command[at]);
				at += 1;
			}
			at += 1;
		} else if (c === '"') {
			beginText();
			push("");
			while (at < command.length && command[at] !== '"') {
				if (
					powershell
						? command[at] === "`" && at + 1 < command.length
						: command[at] === "\\" && /["\\$`]/.test(char(at + 1))
				) {
					at += 1;
				} else if (command[at] === "`") {
					const end = command.indexOf("`", at + 1);
					const code = command.slice(at + 1, end === -1 ? undefined : end);
					inner.push(code);
					push(code);
					at = end === -1 ? command.length : end + 1;
					continue;
				} else if (
					command[at] === "$" &&
					char(at + 1) === "(" &&
					char(at + 2) !== "("
				) {
					const code = inBrackets(command, at + 2, powershell ? "`" : "\\");
					inner.push(code);
					push(`$(${code})`);
					at += code.length + 3;
					continue;
				}
				push(char(at));
				at += 1;
				if (powershell && char(at) === '"' && char(at + 1) === '"') {
					push('"');
					at += 2;
				}
			}
			at += 1;
		} else if (c === "#" && word === undefined) {
			while (at < command.length && command[at] !== "\n") {
				at += 1;
			}
		} else if (c === "&" && char(at) === ">") {
			// `&>file`: the `>` is next.
		} else if (c === ">") {
			// The number of a stream, not a word.
			if (word !== undefined && /^[\d*]*$/.test(word)) {
				word = undefined;
			}
			endWord();
			const adds = char(at) === ">";
			if (adds || char(at) === "|") {
				at += 1;
			}
			// `>&2` is a stream, `>&file` a file.
			const joins = char(at) === "&";
			if (joins) {
				at += 1;
			}
			if (joins && /[\d-]/.test(char(at))) {
				target = "other";
			} else {
				target = adds ? "added" : "replaced";
			}
		} else if (c === "<") {
			endWord();
			const from = at;
			while (char(at) === "<") {
				at += 1;
			}
			// The text after `<<` is looked at with the command.
			if (at - from !== 1) {
				part.fed = true;
			}
			target = "other";
		} else if (c === "|") {
			const or = char(at) === "|";
			if (or) {
				at += 1;
			}
			endPart(!or);
		} else if (c === "&") {
			const twice = char(at) === "&";
			if (twice) {
				at += 1;
			}
			endPart(false);
			if (powershell && !twice) {
				part.called = true;
			}
		} else if (c === "(") {
			// `& (…)` runs what the brackets give.
			if (part.called && part.words.length === 0 && word === undefined) {
				push("&");
			}
			endWord();
			// `V=$(…) program`: the command comes after the bracket.
			brackets.push(
				powershell || part.follows === true || unwrapped(part.words).length > 0,
			);
			endPart(false);
		} else if (c === ")") {
			endPart(false);
			if (brackets.pop()) {
				part.follows = true;
			}
		} else if (c === "{" && powershell && word?.endsWith("$")) {
			// `${env:TEMP}`
			const end = command.indexOf("}", at);
			const to = end === -1 ? command.length : end + 1;
			push(command.slice(at - 1, to));
			at = to;
		} else if (powershell && (c === "{" || c === "}")) {
			endPart(false);
			if (c === "}") {
				part.afterBlock = true;
			}
		} else if ("\n;`".includes(c)) {
			endPart(false);
		} else if (/\s/.test(c)) {
			endWord();
		} else {
			push(c);
		}
	}
	endPart(false);
	return { parts, inner };
}

/** Up to the bracket that closes the one before `from`; those in quotes don't count. */
function inBrackets(text: string, from: number, escapedBy: string): string {
	let open = 1;
	let at = from;
	let quote: string | undefined;
	for (; at < text.length; at += 1) {
		if (text[at] === escapedBy && quote !== "'") {
			at += 1;
		} else if (quote !== undefined) {
			quote = text[at] === quote ? undefined : quote;
		} else if (text[at] === "'" || text[at] === '"') {
			quote = text[at];
		} else if (text[at] === "(") {
			open += 1;
		} else if (text[at] === ")") {
			open -= 1;
			if (open === 0) {
				break;
			}
		}
	}
	return text.slice(from, at);
}

export function isPython(name: string): boolean {
	return /^python[\d.]*$/.test(name);
}

/** Whether the text a program is given is code to it. */
export function isShell(part: CommandPart): boolean {
	const name = programName(unwrapped(part.words)[0] ?? "");
	return SHELLS.has(name) || ["cmd", "pwsh", "powershell"].includes(name);
}

/** What the words of one command hand on. */
export function handedOn(part: CommandPart): HandedOnCode[] {
	const found: HandedOnCode[] = [];
	const add = (code: HandedOnCode | undefined) => {
		if (code) {
			found.push(code);
		}
	};
	part.words.forEach((word, index) => {
		const name = programName(word);
		const rest = part.words.slice(index + 1);
		if (name === "cmd") {
			add(afterCmd(rest));
		} else if (name === "pwsh" || name === "powershell") {
			add(afterPowerShell(name, rest, part.piped));
		} else if (name === "wsl") {
			const first = rest.findIndex((arg) => !arg.startsWith("-"));
			if (first !== -1) {
				add({
					kind: "shell",
					code: rest.slice(first).join(" "),
					reading: "posix",
				});
			}
		} else if (SHELLS.has(name)) {
			const flag = rest.findIndex((arg) => /^-[A-Za-z]*c$/.test(arg));
			if (flag !== -1 && rest[flag + 1] !== undefined) {
				add({ kind: "shell", code: rest[flag + 1], reading: "posix" });
			}
		}
	});

	const [first, ...rest] = unwrapped(part.words);
	if (first === undefined) {
		return found;
	}
	const name = programName(first);
	if (["eval", "iex", "invoke-expression"].includes(name)) {
		const code = rest
			.filter((arg) => arg.toLowerCase() !== "-command")
			.join(" ")
			.trim();
		add(
			code === "" || code.startsWith("$")
				? {
						kind: "unseen",
						how: `\`${name}\` of what is only known when it runs`,
					}
				: {
						kind: "shell",
						code,
						reading: name === "eval" ? "posix" : "powershell",
					},
		);
	} else if (["start-process", "saps", "start"].includes(name)) {
		const names = ["-filepath", "-argumentlist", "-args"];
		add({
			kind: "shell",
			code: rest
				.filter((arg) => !names.includes(arg.toLowerCase()))
				.map((arg) => arg.replace(/,/g, " "))
				.join(" "),
			// The first word is always a program.
			reading: "cmd",
		});
	} else if (
		part.piped &&
		rest.every((arg) => arg.startsWith("-")) &&
		(SHELLS.has(name) || name === "cmd")
	) {
		add({ kind: "unseen", how: `\`${name}\` running what it is given` });
	} else if (LANGUAGES.has(name) || isPython(name)) {
		add({ kind: "language", program: name });
	}
	return found;
}

function afterCmd(words: string[]): HandedOnCode | undefined {
	for (let at = 0; at < words.length && words[at].startsWith("/"); at += 1) {
		// Git Bash wants the slash twice.
		const flag = words[at].replace(/^\/+/, "");
		if (/^[ck]/i.test(flag)) {
			// `/cdel x` is `/c del x`.
			const code = [flag.slice(1), ...words.slice(at + 1)].join(" ");
			return {
				kind: "shell",
				code: code.replace(/\^/g, "").trimStart(),
				reading: "cmd",
			};
		}
	}
	return undefined;
}

const POWERSHELL_FLAGS_WITH_VALUE = [
	"-executionpolicy",
	"-ep",
	"-windowstyle",
	"-version",
	"-inputformat",
	"-outputformat",
	"-configurationname",
	"-workingdirectory",
	"-wd",
	"-psconsolefile",
	"-settingsfile",
	"-custompipename",
];

function afterPowerShell(
	name: string,
	words: string[],
	piped: boolean,
): HandedOnCode | undefined {
	// A bare word is a file to the newer one.
	const isFile = (index: number) =>
		name === "pwsh" &&
		words[index] !== undefined &&
		!/^[-/]/.test(words[index]);
	if (isFile(0)) {
		return undefined;
	}
	let at = 0;
	while (at < words.length) {
		const flag = words[at].toLowerCase().replace(/^\//, "-");
		const isShortOf = (whole: string) =>
			flag.length >= 2 && whole.startsWith(flag);
		if (!flag.startsWith("-") || flag === "-") {
			break;
		}
		at += 1;
		if (
			isShortOf("-command") ||
			isShortOf("-commandwithargs") ||
			flag === "-cwa"
		) {
			break;
		}
		if (isShortOf("-encodedcommand") || flag === "-ec") {
			return { kind: "unseen", how: `\`${name}\` with an encoded command` };
		}
		if (isShortOf("-file")) {
			return undefined;
		}
		if (
			POWERSHELL_FLAGS_WITH_VALUE.some(isShortOf) &&
			words[at] !== undefined &&
			!words[at].startsWith("-")
		) {
			at += 1;
		}
		if (isFile(at)) {
			return undefined;
		}
	}
	const code = words.slice(at).join(" ").trim();
	if (code !== "" && code !== "-") {
		return { kind: "shell", code, reading: "powershell" };
	}
	return piped
		? { kind: "unseen", how: `\`${name}\` running what it is given` }
		: undefined;
}
