/**
 * Plan-mode command blacklist for run_commands.
 *
 * Plan mode keeps run_commands available for read-only investigation, but
 * models (especially weaker ones) use it to edit files anyway. When the plan
 * preset sets `blockFileEditingCommands`, createShellTool checks each command
 * against this blacklist before executing and returns a tool error instead of
 * running anything that looks like a file modification.
 *
 * This is a simple blacklist, not a shell interpreter. Commands are lightly
 * preprocessed (quoted text, heredoc bodies, escapes, and comments are masked
 * so they cannot false-positive), split on shell separators, and the leading
 * command word of each part is compared against the lists below; output
 * redirection to files is also rejected. Code in quotes for another shell or a
 * language (`bash -c "…"`, `python -c "…"`) is looked through too. It will not
 * catch every possible mutation — it exists to stop the common ways models edit
 * files from the shell, and entries are easy to add.
 */

import {
	handedOn,
	isPython,
	isShell,
	programName,
	type Reading,
	readCommand,
	splitHeredocs,
	unwrapped,
} from "./command-words";
import type { StructuredCommandInput } from "./schemas";

/** Commands that create, modify, or delete files. */
const BLOCKED_COMMANDS = new Set([
	// POSIX
	"rm",
	"rmdir",
	"unlink",
	"mv",
	"cp",
	"dd",
	"touch",
	"mkdir",
	"ln",
	"link",
	"chmod",
	"chown",
	"chgrp",
	"truncate",
	"shred",
	"install",
	"patch",
	"rsync",
	"mkfifo",
	"mknod",
	// Windows / PowerShell
	"del",
	"erase",
	"move",
	"ren",
	"rename",
	"md",
	"rd",
	"mklink",
	"copy",
	"xcopy",
	"robocopy",
	"new-item",
	"ni",
	"remove-item",
	"move-item",
	"copy-item",
	"rename-item",
	"set-content",
	"add-content",
	"clear-content",
	"out-file",
	// Unambiguous PowerShell aliases of the cmdlets above
	"mi",
	"ri",
	"cpi",
	"rni",
	"ac",
	"clc",
	// Cmdlets that write files or settings
	"tee-object",
	"expand-archive",
	"compress-archive",
	"export-csv",
	"export-clixml",
	"set-itemproperty",
	"new-itemproperty",
	"remove-itemproperty",
	"clear-recyclebin",
	"setx",
	"takeown",
]);

/** Subcommands that mutate state, keyed by the command they belong to. */
const GIT_SUBCOMMANDS = new Set([
	"add",
	"am",
	"apply",
	"checkout",
	"cherry-pick",
	"clean",
	"clone",
	"commit",
	"init",
	"merge",
	"mv",
	"pull",
	"push",
	"rebase",
	"reset",
	"restore",
	"revert",
	"rm",
	"stash",
	"submodule",
	"switch",
	"worktree",
]);
const NODE_PM_SUBCOMMANDS = new Set([
	"install",
	"i",
	"ci",
	"add",
	"remove",
	"rm",
	"uninstall",
	"unlink",
	"link",
	"update",
	"up",
	"upgrade",
	"dedupe",
	"prune",
	"publish",
]);
const PIP_SUBCOMMANDS = new Set(["install", "uninstall", "add", "remove"]);
const CARGO_SUBCOMMANDS = new Set([
	"add",
	"remove",
	"rm",
	"install",
	"uninstall",
	"update",
	"new",
	"init",
	"publish",
	"fix",
]);
const GEM_SUBCOMMANDS = new Set(["install", "uninstall", "update", "cleanup"]);
const COMPOSER_SUBCOMMANDS = new Set([
	"install",
	"require",
	"remove",
	"update",
]);
const GO_SUBCOMMANDS = new Set(["install", "get"]);
const DOTNET_SUBCOMMANDS = new Set(["add", "remove"]);
const WINGET_SUBCOMMANDS = new Set(["install", "uninstall", "upgrade"]);
const REG_SUBCOMMANDS = new Set([
	"add",
	"delete",
	"copy",
	"import",
	"restore",
	"load",
	"unload",
]);
const NUGET_SUBCOMMANDS = new Set(["install", "update", "delete", "push"]);
const SYSTEM_PM_SUBCOMMANDS = new Set([
	"install",
	"reinstall",
	"remove",
	"purge",
	"uninstall",
	"upgrade",
	"autoremove",
	"add",
	"del",
]);
const BLOCKED_SUBCOMMANDS: Record<string, Set<string>> = {
	git: GIT_SUBCOMMANDS,
	npm: NODE_PM_SUBCOMMANDS,
	pnpm: NODE_PM_SUBCOMMANDS,
	yarn: NODE_PM_SUBCOMMANDS,
	bun: NODE_PM_SUBCOMMANDS,
	pip: PIP_SUBCOMMANDS,
	pip3: PIP_SUBCOMMANDS,
	pipx: PIP_SUBCOMMANDS,
	uv: PIP_SUBCOMMANDS,
	cargo: CARGO_SUBCOMMANDS,
	apt: SYSTEM_PM_SUBCOMMANDS,
	"apt-get": SYSTEM_PM_SUBCOMMANDS,
	dnf: SYSTEM_PM_SUBCOMMANDS,
	yum: SYSTEM_PM_SUBCOMMANDS,
	apk: SYSTEM_PM_SUBCOMMANDS,
	brew: SYSTEM_PM_SUBCOMMANDS,
	snap: SYSTEM_PM_SUBCOMMANDS,
	gem: GEM_SUBCOMMANDS,
	composer: COMPOSER_SUBCOMMANDS,
	go: GO_SUBCOMMANDS,
	dotnet: DOTNET_SUBCOMMANDS,
	winget: WINGET_SUBCOMMANDS,
	nuget: NUGET_SUBCOMMANDS,
	reg: REG_SUBCOMMANDS,
};

/**
 * Read-only forms of otherwise-mutating git subcommands, keyed by
 * subcommand: `git stash list` inspects, `git stash` mutates.
 */
const READ_ONLY_GIT_FORMS: Record<string, Set<string>> = {
	stash: new Set(["list", "show"]),
	worktree: new Set(["list"]),
	submodule: new Set(["status", "summary"]),
};

/**
 * Redirect targets that never persist data to a file. Temp locations are
 * also allowed: the run_commands description tells models to capture
 * long-running output in a tmp file, and that never touches the workspace.
 * `..` segments are rejected so a temp prefix cannot smuggle a path back
 * into the workspace (`/tmp/../home/user/project/x`).
 */
export function isAllowedRedirectTarget(rawTarget: string): boolean {
	const target = rawTarget.replace(/["']/g, "");
	if (/^(\/dev\/(null|stdout|stderr|tty)|nul:?|\$null)$/i.test(target)) {
		return true;
	}
	if (target.includes("..")) {
		return false;
	}
	return (
		target.startsWith("/tmp/") ||
		target.startsWith("/var/tmp/") ||
		target.startsWith("$TMPDIR") ||
		target.startsWith("${TMPDIR") ||
		// Windows temp locations (cmd and PowerShell forms)
		/^%te?mp%/i.test(target) ||
		/^\$env:te?mp/i.test(target)
	);
}

/**
 * Mask the parts of a command string that are data rather than commands, so
 * the blacklist scan below cannot false-positive on them: heredoc bodies are
 * dropped, and special characters inside quotes / behind backslash escapes /
 * after a comment marker are replaced with "_".
 */
function maskNonCommandText(command: string): string {
	// Drop heredoc bodies (everything between `<<DELIM` and the DELIM line).
	const lines = command.split("\n");
	const kept: string[] = [];
	let heredocDelimiter: string | undefined;
	for (const line of lines) {
		if (heredocDelimiter !== undefined) {
			if (line.replace(/^\t+/, "") === heredocDelimiter) {
				heredocDelimiter = undefined;
			}
			continue;
		}
		kept.push(line);
		const heredoc = line.match(
			/(?<![<])<<-?\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_./-]+))/,
		);
		if (heredoc) {
			heredocDelimiter = heredoc[1] ?? heredoc[2] ?? heredoc[3];
		}
	}
	return (
		kept
			.join("\n")
			// Arithmetic expansion ($((3 > 2))) holds comparisons, not
			// commands or redirections.
			.replace(/\$\(\([\s\S]*?\)\)/g, "_")
			// Backslash-escaped characters are literal text.
			.replace(/\\./g, "_")
			// Special characters inside quotes are literal text; spaces are
			// masked too so a quoted span stays a single token.
			.replace(/"[^"]*"|'[^']*'/g, (span) =>
				span.replace(/[\s<>|;&$()`#\\]/g, "_"),
			)
			// Comments.
			.replace(/(?:^|\s)#.*$/gm, " ")
	);
}

/** `git config a b`, `git branch new`, `git tag v1`, `git remote add …`: these read with other arguments. */
function gitFormWrites(subcommand: string, args: readonly string[]): boolean {
	const names = args.filter((arg) => !arg.startsWith("-"));
	const has = (flags: RegExp) => args.some((arg) => flags.test(arg));
	switch (subcommand) {
		case "config":
			return (
				has(
					/^(?:-e|--(?:edit|add|unset|unset-all|replace-all|(?:rename|remove)-section))$/,
				) ||
				/^(?:set|unset|edit|rename-section|remove-section)$/.test(
					names[0] ?? "",
				) ||
				(names.length > 1 &&
					!/^(?:get|list)$/.test(names[0]) &&
					!has(/^(?:--get|-f$|--file$|--blob$|--type$|--default$)/))
			);
		case "branch":
			return (
				has(
					/^(?:-[dDmMcCfu]|--(?:delete|move|copy|force|edit-description|unset-upstream|set-upstream-to.*))$/,
				) ||
				(args[0] !== undefined && !args[0].startsWith("-"))
			);
		case "tag":
			return (
				has(/^(?:-[dasfum]|--(?:delete|annotate|sign|force|message.*))$/) ||
				(args[0] !== undefined && !args[0].startsWith("-"))
			);
		case "remote":
			return /^(?:add|remove|rm|rename|prune|update|set-.*)$/.test(
				names[0] ?? "",
			);
		default:
			return false;
	}
}

/** Archives and formatters: they write unless told to only look. */
function writesUnlessAsked(
	name: string,
	args: readonly string[],
): string | undefined {
	const has = (flags: RegExp) => args.some((arg) => flags.test(arg));
	switch (name) {
		case "tar":
		case "bsdtar":
			// `tar tf a.tar`, `tar -tzf`, `tar --list`
			return /^-?[A-Za-z]*t/.test(args[0] ?? "") ||
				has(/^(?:-[A-Za-z]*t[A-Za-z]*|--list|--version|--help)$/)
				? undefined
				: "`tar` (writes files)";
		case "unzip":
			return has(/^-[A-Za-z]*[lptvZ]/) ? undefined : "`unzip` (writes files)";
		case "gzip":
		case "gunzip":
		case "bzip2":
		case "bunzip2":
		case "xz":
		case "unxz":
			return has(/^(?:-[A-Za-z]*[clt][A-Za-z]*|--(?:stdout|list|test))$/)
				? undefined
				: `\`${name}\` (writes files)`;
		case "certutil":
			return has(/^[-/](?:hashfile|dump|store|verify|\?)$/i)
				? undefined
				: "`certutil` (may write files)";
		case "cargo":
			return args.find((arg) => !/^[-+]/.test(arg)) === "fmt" &&
				!has(/^--check$/)
				? "`cargo fmt`"
				: undefined;
		case "attrib":
			return has(/^[+-][a-z]$/i) ? "`attrib`" : undefined;
		case "icacls":
			return has(
				/^\/(?:grant|deny|remove|reset|restore|setowner|setintegritylevel|inheritance|substitute)/i,
			)
				? "`icacls`"
				: undefined;
		case "rustfmt":
		case "black":
			return has(/^--(?:check|diff|version|help)$/) ? undefined : `\`${name}\``;
		case "gofmt":
			return has(/^-w$/) ? "`gofmt -w`" : undefined;
		default:
			break;
	}
	// `eslint --fix`, `npx prettier --write`, `biome check --write`.
	const flag = args.find((arg) => /^--(?:fix|write)$/.test(arg));
	return flag && !/^(?:echo|grep|rg|git|find)$/.test(name)
		? `\`${name} ${flag}\``
		: undefined;
}

/** Check one command's tokens (command word + args) against the blacklist. */
function checkTokens(tokens: readonly string[]): string | undefined {
	const [first, ...args] = unwrapped(tokens);
	if (first === undefined) {
		return undefined;
	}
	const name = programName(first);

	// `| tee /tmp/log` is the documented way to capture output; only file
	// arguments outside tmp are a mutation.
	if (name === "tee") {
		const fileArgs = args.filter((arg) => !arg.startsWith("-"));
		return fileArgs.some((arg) => !isAllowedRedirectTarget(arg))
			? "`tee`"
			: undefined;
	}

	if (BLOCKED_COMMANDS.has(name)) {
		return `\`${name}\``;
	}

	const writes = writesUnlessAsked(name, args);
	if (writes) {
		return writes;
	}

	const subcommands = BLOCKED_SUBCOMMANDS[name];
	if (subcommands) {
		// Help output never mutates (`git switch --help`).
		if (
			name === "git" &&
			args.some((arg) => arg === "--help" || arg === "-h")
		) {
			return undefined;
		}
		// First non-option arg is the subcommand; `git -c k=v` / `git -C dir`
		// take a value, so skip that too.
		let cursor = 0;
		while (cursor < args.length && args[cursor].startsWith("-")) {
			cursor += name === "git" && /^-[cC]$/.test(args[cursor]) ? 2 : 1;
		}
		const subcommand = args[cursor]?.toLowerCase();
		if (subcommand && subcommands.has(subcommand)) {
			const next = args[cursor + 1]?.toLowerCase();
			if (
				name === "git" &&
				next !== undefined &&
				READ_ONLY_GIT_FORMS[subcommand]?.has(next)
			) {
				return undefined;
			}
			return `\`${name} ${subcommand}\``;
		}
		if (
			name === "git" &&
			subcommand &&
			gitFormWrites(subcommand, args.slice(cursor + 1))
		) {
			return `\`git ${subcommand}\``;
		}
		// Classic yarn with no subcommand runs an install.
		if (name === "yarn" && args.length === 0) {
			return "`yarn` (install)";
		}
		return undefined;
	}

	// `python -m pip install ...` is pip.
	if (isPython(name)) {
		const moduleIndex = args.indexOf("-m");
		const module =
			moduleIndex === -1 ? undefined : args[moduleIndex + 1]?.toLowerCase();
		if (module === "pip" || module === "pip3") {
			const subcommand = args
				.slice(moduleIndex + 2)
				.find((arg) => !arg.startsWith("-"))
				?.toLowerCase();
			if (subcommand && PIP_SUBCOMMANDS.has(subcommand)) {
				return `\`pip ${subcommand}\``;
			}
		}
		return undefined;
	}

	// In-place edit flags on otherwise read-only text tools. The flag cluster
	// must end at the lowercase `i` (optionally followed by a `.suffix`), so
	// value-taking uppercase flags like `perl -Ilib` do not match.
	const IN_PLACE_FLAG = /^-[A-Za-z]*i(\..*)?$/;
	if (
		(name === "sed" || name === "gsed") &&
		args.some((arg) => IN_PLACE_FLAG.test(arg) || arg.startsWith("--in-place"))
	) {
		return "`sed -i` (in-place edit)";
	}
	if (name === "perl" && args.some((arg) => IN_PLACE_FLAG.test(arg))) {
		return "`perl -i` (in-place edit)";
	}
	if (/^[gnm]?awk$/.test(name)) {
		const usesInplace = args.some(
			(arg, argIndex) =>
				((arg === "-i" || arg === "--include") &&
					args[argIndex + 1]?.startsWith("inplace")) ||
				(arg.startsWith("-i") && arg.slice(2).startsWith("inplace")) ||
				arg.startsWith("--include=inplace"),
		);
		if (usesInplace) {
			return "`awk -i inplace` (in-place edit)";
		}
		return undefined;
	}
	if (
		name === "sort" &&
		args.some((arg) => arg.startsWith("-o") || arg.startsWith("--output"))
	) {
		return "`sort -o` (writes a file)";
	}
	if (name === "curl") {
		const writesFile = args.some(
			(arg) =>
				(!arg.startsWith("--") && /^-[A-Za-z]*[oO]/.test(arg)) ||
				arg.startsWith("--output") ||
				arg.startsWith("--remote-name"),
		);
		return writesFile ? "`curl -o` (writes a file)" : undefined;
	}
	if (["invoke-webrequest", "iwr", "invoke-restmethod", "irm"].includes(name)) {
		return args.some((arg) => /^-outf/i.test(arg))
			? `\`${name} -OutFile\` (writes a file)`
			: undefined;
	}
	if (name === "wget") {
		const readOnly = args.some(
			(arg, argIndex) =>
				arg === "--spider" ||
				/^-[A-Za-z]*O-$/.test(arg) ||
				arg === "--output-document=-" ||
				(arg === "-O" && args[argIndex + 1] === "-"),
		);
		return readOnly ? undefined : "`wget` (downloads files)";
	}
	if (name === "find") {
		if (args.includes("-delete")) {
			return "`find -delete`";
		}
		for (let argIndex = 0; argIndex < args.length; argIndex += 1) {
			if (!["-exec", "-execdir", "-ok", "-okdir"].includes(args[argIndex])) {
				continue;
			}
			const tail: string[] = [];
			for (
				let cursor = argIndex + 1;
				cursor < args.length && args[cursor] !== ";" && args[cursor] !== "+";
				cursor += 1
			) {
				tail.push(args[cursor]);
			}
			const nested = checkTokens(tail);
			if (nested) {
				return nested;
			}
		}
		return undefined;
	}

	return undefined;
}

// What writes, deletes or starts programs in Python, JavaScript, Ruby, Perl, PHP and awk.
const CODE_WRITES = new RegExp(
	[
		/\bopen\s*\((?:[^()\n;]|\([^()\n]*\))*?,\s*(?:mode\s*=\s*)?\\?["'](?:[wax][bt+]*|r[bt]*\+[bt]?)\\?["']/,
		/\.open\s*\(\s*(?:mode\s*=\s*)?\\?["'](?:[wax][bt+]*|r[bt]*\+[bt]?)\\?["']/,
		/\bopen\b[^;\n]*?["']\s*\+?>/,
		/\b(?:write_(?:text|bytes)|(?:write|append|copy)File(?:Sync)?|createWriteStream|(?:write|append|truncate|chmod)Sync)\b/,
		/\.(?:rename|renames|unlink|rmdir|removedirs|rmtree|mkdir|mkdirs|makedirs|mkdtemp|touch|truncate|symlink|symlink_to|hardlink_to|chmod|rm|cp|extractall)(?:Sync)?\s*\(/,
		/\bos\.(?:remove|replace|system|popen|startfile|exec\w*|spawn\w*)\s*\(/,
		/\bshutil\.(?:copy\w*|move|make_archive|unpack_archive|chown)\s*\(/,
		/\b(?:subprocess|child_process|FileUtils|shell_exec|file_put_contents|fwrite|execSync|spawnSync)\b/,
		/\bDeno\.(?:write|remove|run|Command|mkdir|rename|copy|create|truncate|open)\w*/,
		/\bBun\.(?:write|spawn|\$)\w*/,
		/\bFile\.(?:write|delete|rename)\b/,
		/\bIO\.popen\b/,
		/\b(?:system|unlink)\s*\(/,
	]
		.map((pattern) => pattern.source)
		.join("|"),
);
/** awk's and Perl's `print $1 > "file"`. */
const PRINTS_TO_FILE = /\bprintf?\b[^;}\n]*>\s*\\?["(]/;
/** .NET calls from PowerShell that write, and code made from text, which can't be read here. */
const DOT_NET_FILE_CALL =
	/\[(?:system\.)?io\.\w+\]::(?:write|append|delete|move|copy|create|replace|set)\w*|\[(?:system\.management\.automation\.)?scriptblock\]::create/i;

/** Code within code within code: nobody writes that to be understood. */
export const MAX_CODE_DEPTH = 5;

/** The shells a command may be written for: on Windows it is read as each of them would. */
export const COMMAND_READINGS: readonly Reading[] =
	process.platform === "win32" ? ["posix", "powershell"] : ["posix"];

/** What {@link checkTokens} finds in a command read word by word, and in the code it hands on. */
function checkWords(
	command: string | StructuredCommandInput,
	readings: readonly Reading[],
	depth: number,
): string | undefined {
	const raw =
		typeof command === "string"
			? command
			: [command.command, ...(command.args ?? [])].join(" ");
	const checkShellCode = (code: string) =>
		depth >= MAX_CODE_DEPTH
			? "code within code"
			: findFileEditingCommand(code, readings, depth + 1);

	for (const reading of readings) {
		const { parts, inner } = commandParts(command, reading);
		for (const part of parts) {
			const target = [...part.into, ...part.addsTo].find(
				(file) => !isAllowedRedirectTarget(file),
			);
			if (target !== undefined) {
				return `output redirection (\`> ${target}\`)`;
			}
			// `$x = New-Item a`
			const isAssigned =
				/^\$/.test(part.words[0] ?? "") && part.words[1] === "=";
			const blocked = checkTokens(
				isAssigned ? part.words.slice(2) : part.words,
			);
			if (blocked) {
				return blocked;
			}
			const call =
				reading === "powershell"
					? part.words.join(" ").match(DOT_NET_FILE_CALL)
					: undefined;
			if (call) {
				return `\`${call[0]}\``;
			}
			for (const code of handedOn(part)) {
				let found: string | undefined;
				if (code.kind === "shell") {
					found = checkShellCode(code.code);
				} else if (code.kind === "unseen") {
					found = code.how;
				} else {
					const call =
						raw.match(CODE_WRITES) ??
						(/awk$|^perl$/.test(code.program)
							? raw.match(PRINTS_TO_FILE)
							: null);
					found = call
						? `\`${code.program}\` with \`${call[0].trim().replace(/\($/, "")}\``
						: undefined;
				}
				if (found) {
					return found;
				}
			}
		}
		for (const code of inner) {
			const found = checkShellCode(code);
			if (found) {
				return found;
			}
		}
	}
	return undefined;
}

/** The parts of a command, and the code in it that isn't a word of theirs (`"$(…)"`, the text `bash <<EOF` is given). */
export function commandParts(
	command: string | StructuredCommandInput,
	reading: Reading,
): ReturnType<typeof readCommand> {
	if (typeof command !== "string") {
		// Structured argv is executed without shell parsing.
		const words = [command.command, ...(command.args ?? [])];
		return {
			parts: [{ words, into: [], addsTo: [], piped: false }],
			inner: [],
		};
	}
	const { command: text, texts } = splitHeredocs(command);
	// Arithmetic expansion ($((3 > 2))) holds comparisons, not redirections.
	const { parts, inner } = readCommand(
		text.replace(/\$\(\([\s\S]*?\)\)/g, "_"),
		reading,
	);
	return { parts, inner: parts.some(isShell) ? [...inner, ...texts] : inner };
}

/**
 * Inspect a run_commands entry and return a short description of the first
 * file-modifying construct found, or undefined when the command looks
 * read-only.
 */
export function findFileEditingCommand(
	command: string | StructuredCommandInput,
	readings: readonly Reading[] = COMMAND_READINGS,
	depth = 0,
): string | undefined {
	return checkUnquotedText(command) ?? checkWords(command, readings, depth);
}

function checkUnquotedText(
	command: string | StructuredCommandInput,
): string | undefined {
	if (typeof command !== "string") {
		// Structured argv is executed without shell parsing, so only the
		// executable and argv matter (a ">" argument is a literal string).
		return checkTokens([command.command, ...(command.args ?? [])]);
	}

	const masked = maskNonCommandText(command);

	// Output redirection to a file (`>`, `>>`, `&>`), allowing /dev sinks,
	// fd duplication (`2>&1`, `>&2`), and /tmp output capture.
	const redirects = masked.matchAll(
		/(?:^|[^<>])(?:>{1,2}|&>{1,2})\s*([^\s;&|<>()]+)/g,
	);
	for (const redirect of redirects) {
		if (!isAllowedRedirectTarget(redirect[1])) {
			return `output redirection (\`> ${redirect[1]}\`)`;
		}
	}

	// Check the command word of every simple command in the string.
	for (const segment of masked.split(/[\n;|&()`]+/)) {
		const blocked = checkTokens(segment.trim().split(/\s+/).filter(Boolean));
		if (blocked) {
			return blocked;
		}
	}
	return undefined;
}

/**
 * Tool error returned in place of executing a blocked command in plan mode.
 */
export function formatPlanModeBlockedCommandError(reason: string): string {
	return (
		`Command not executed: ${reason} can modify files, and file modifications are blocked in plan mode. ` +
		"You are in PLAN MODE — explore, analyze, and present a plan; do not make changes. " +
		"Use read-only commands to inspect the project (redirecting output to /tmp, or %TEMP% on Windows, is allowed), " +
		"and if this change is part of the task, put it in your plan so it can run after the user approves switching to act mode."
	);
}
