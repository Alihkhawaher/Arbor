// Keeps the files of a project's .arborignore from the agent's tools. It is a `beforeTool` hook, so it counts
// for the lead agent, sub agents and the VS Code extension's own tools alike, and a refused call asks for no approval.
// It is a rule for the agent, not a lock: a program the agent starts can still open any file.
import { readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type {
	AgentBeforeToolContext,
	AgentBeforeToolResult,
	AgentExtension,
} from "@cline/shared";
import {
	type IgnoreRules,
	loadIgnoreRules,
} from "../../services/workspace/ignore-rules";
import { DefaultToolNames } from "./constants";
import { PATCH_MARKERS } from "./executors/apply-patch-parser";
import { normalizeRunCommandsInput } from "./helpers";
import type { StructuredCommandInput } from "./schemas";

export const IGNORE_EXTENSION_NAME = "core.arborignore";

/** The VS Code extension's tools that take files, and the fields that name them. */
const MEDIA_TOOLS = new Set([
	"delete_files",
	"read_media",
	"edit_image",
	"generate_speech",
	"generate_image",
	"generate_video",
	"transcribe_audio",
]);
const MEDIA_FIELDS = new Set([
	"path",
	"paths",
	"image",
	"images",
	"mask",
	"save_to",
]);

/** Commands that show, copy or send what is in a file. */
const READERS = new Set(
	(
		"cat tac nl less more head tail bat strings xxd od hexdump base64 diff cmp jq yq cut sort uniq tee source . " +
		"cp mv scp rsync curl wget tar zip 7z openssl grep egrep fgrep rg ag awk gawk sed findstr type copy xcopy " +
		"robocopy move certutil get-content gc select-string sls copy-item cpi move-item mi import-csv format-hex"
	).split(" "),
);
/** Of those, the ones whose first argument is a pattern or a script, not a file. */
const PATTERN_FIRST = new Set(
	"grep egrep fgrep rg ag awk gawk sed jq yq findstr select-string sls".split(
		" ",
	),
);
/** Commands that change a file; with the ones above they are refused on the ignore file itself. */
const CHANGERS = new Set(
	(
		"rm del erase unlink truncate mv move ren rename cp copy tee sed remove-item ri set-content sc add-content ac " +
		"clear-content clc out-file rename-item rni move-item mi copy-item cpi new-item ni"
	).split(" "),
);
const SHELLS = new Set("bash sh zsh dash cmd powershell pwsh wsl".split(" "));
const PREFIXES = new Set("sudo env command time nohup".split(" "));

type Token = { text: string; op?: boolean };

/** Splits a command line into words and operators. A backslash stays as it is, for Windows paths. */
function tokens(line: string): Token[] {
	const found: Token[] = [];
	const pattern =
		/\$\(|&&|\|\||>>|[|;&<>()`\r\n]|(?:"(?:\\"|[^"])*"|'[^']*'|\\ |[^\s|;&<>()`"'])+/g;
	for (const [text] of line.matchAll(pattern)) {
		const op = /^(?:\$\(|&&|\|\||>>|[|;&<>()`\r\n])$/.test(text);
		found.push(
			op
				? { text, op }
				: { text: text.replace(/\\ /g, " ").replace(/["']/g, "") },
		);
	}
	return found;
}

function commandName(word: string): string {
	return word
		.replace(/^.*[\\/](?=.)/, "")
		.toLowerCase()
		.replace(/\.(exe|cmd|bat)$/, "");
}

/** The paths a word may name: itself, what follows a "=", without curl's "@", and what its * and ? stand for. */
function namedPaths(word: string, folder: string): string[] {
	const names = [word, ...word.split(","), word.slice(word.indexOf("=") + 1)]
		.map((name) => name.replace(/^@/, ""))
		.map((name) =>
			process.platform === "win32"
				? name.replace(/^\/([a-z])\//i, "$1:/")
				: name,
		)
		.filter((name) => name && !/^[a-z][a-z0-9+.-]+:\/\//i.test(name));
	return [...new Set(names)].flatMap((name) => {
		if (!/[*?]/.test(name)) {
			const path = resolve(folder, name);
			return statSync(path, { throwIfNoEntry: false }) ? [path] : [];
		}
		const at = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1;
		const pattern = new RegExp(
			`^${name
				.slice(at)
				.replace(/[.+^${}()|[\]\\]/g, "\\$&")
				.replace(/\*/g, ".*")
				.replace(/\?/g, ".")}$`,
			"i",
		);
		const parent = resolve(folder, name.slice(0, at));
		try {
			return readdirSync(parent)
				.filter((entry) => pattern.test(entry))
				.map((entry) => resolve(parent, entry));
		} catch {
			return [];
		}
	});
}

/** The first kept file that a command line reads or changes. */
function keptInCommand(
	line: string | Token[],
	cwd: string,
	rules: IgnoreRules,
): string | undefined {
	let folder = cwd;
	let words: string[] = [];
	const all = typeof line === "string" ? tokens(line) : line;

	const checkWords = (): string | undefined => {
		while (words[0] && (PREFIXES.has(words[0]) || /^\w+=/.test(words[0]))) {
			words.shift();
		}
		const [first, ...args] = words;
		words = [];
		if (!first) return undefined;
		const name = commandName(first);
		if (
			(name === "cd" || name === "set-location" || name === "pushd") &&
			args.length
		) {
			folder = resolve(
				folder,
				namedPaths(args[args.length - 1], folder)[0] ?? ".",
			);
			return undefined;
		}
		if (SHELLS.has(name)) {
			const inner = args.filter((arg) => !/^[-/]\w+$/.test(arg));
			return inner.length
				? keptInCommand(inner.join(" "), folder, rules)
				: undefined;
		}
		const reads = READERS.has(name);
		const changes = CHANGERS.has(name);
		if (!reads && !changes) return undefined;
		const named = args.filter(
			(arg) => !arg.startsWith("-") || arg.includes("="),
		);
		const patternGiven = args.some((arg) =>
			/^-(e|f|-regexp|-file|pattern)/i.test(arg),
		);
		if (PATTERN_FIRST.has(name) && !patternGiven) named.shift();
		for (const arg of named) {
			for (const path of namedPaths(arg, folder)) {
				if (reads && rules.keeps(path)) return arg;
				if (changes && rules.isIgnoreFile(path)) return arg;
			}
		}
		return undefined;
	};

	for (let i = 0; i < all.length; i++) {
		const { text, op } = all[i];
		if (!op) {
			words.push(text);
			continue;
		}
		if (text === "<" || text === ">" || text === ">>") {
			const target = all[i + 1];
			if (!target || target.op) continue;
			i++;
			// A new file in a kept folder isn't there yet, so the path itself counts too.
			for (const path of [
				resolve(folder, target.text),
				...namedPaths(target.text, folder),
			]) {
				if (rules.keeps(path)) return target.text;
				if (text !== "<" && rules.isIgnoreFile(path)) return target.text;
			}
			continue;
		}
		const kept = checkWords();
		if (kept) return kept;
	}
	return checkWords();
}

/** Every text under a read_files input: the paths, however the model wrote them. */
function readPaths(input: unknown): string[] {
	if (typeof input === "string") return [input];
	if (Array.isArray(input)) return input.flatMap(readPaths);
	if (!input || typeof input !== "object") return [];
	const { files, file_paths, paths, path } = input as Record<string, unknown>;
	return [files, file_paths, paths, path].flatMap(readPaths);
}

function patchPaths(input: unknown): string[] {
	const text =
		typeof input === "string" ? input : (input as { input?: unknown })?.input;
	if (typeof text !== "string") return [];
	const { ADD, UPDATE, DELETE, MOVE } = PATCH_MARKERS;
	return text.split(/\r?\n/).flatMap((line) => {
		const marker = [ADD, UPDATE, DELETE, MOVE].find((m) =>
			line.trim().startsWith(m.trim()),
		);
		return marker ? [line.trim().slice(marker.trim().length).trim()] : [];
	});
}

function mediaPaths(input: unknown, named = false): string[] {
	if (typeof input === "string") {
		return named && !/^(data:|[a-z][a-z0-9+.-]+:\/\/)/i.test(input)
			? [input]
			: [];
	}
	if (Array.isArray(input))
		return input.flatMap((item) => mediaPaths(item, named));
	if (!input || typeof input !== "object") return [];
	return Object.entries(input).flatMap(([key, value]) =>
		mediaPaths(value, MEDIA_FIELDS.has(key)),
	);
}

/** The first path of a tool call that the agent may not use, as the agent wrote it. */
export function findKeptPath(
	tool: string,
	input: unknown,
	cwd: string,
	rules: IgnoreRules,
): string | undefined {
	switch (tool) {
		case DefaultToolNames.READ_FILES:
			return readPaths(input).find((path) => rules.keeps(path));
		case DefaultToolNames.EDITOR:
		case DefaultToolNames.APPLY_PATCH: {
			const paths =
				tool === DefaultToolNames.EDITOR ? readPaths(input) : patchPaths(input);
			return paths.find(
				(path) => rules.keeps(path) || rules.isIgnoreFile(path),
			);
		}
		case DefaultToolNames.RUN_COMMANDS: {
			let commands: Array<string | StructuredCommandInput>;
			try {
				commands = normalizeRunCommandsInput(input);
			} catch {
				// Not a readable input: the tool gives its own error.
				return undefined;
			}
			for (const command of commands) {
				const kept = keptInCommand(
					typeof command === "string"
						? command
						: [command.command, ...(command.args ?? [])].map((text) => ({
								text,
							})),
					cwd,
					rules,
				);
				if (kept) return kept;
			}
			return undefined;
		}
		default:
			return MEDIA_TOOLS.has(tool)
				? mediaPaths(input).find((path) => rules.keeps(path))
				: undefined;
	}
}

export function createIgnoreExtension(cwd: string): AgentExtension {
	return {
		name: IGNORE_EXTENSION_NAME,
		manifest: { capabilities: ["hooks"] },
		hooks: {
			beforeTool: (
				context: AgentBeforeToolContext,
			): AgentBeforeToolResult | undefined => {
				const rules = loadIgnoreRules(cwd);
				if (!rules) return undefined;
				const kept = findKeptPath(context.tool.name, context.input, cwd, rules);
				if (!kept) return undefined;
				return {
					skip: true,
					reason: rules.isIgnoreFile(kept)
						? `Not done: only the user changes "${kept}", the list of files kept from you. Ask the user to do it.`
						: `Not done: this project's ${rules.names} keeps "${kept}" from you, and nothing of this call was run. Go on without that file, or ask the user to change ${rules.names}. Don't look for another way to it.`,
				};
			},
		},
	};
}
