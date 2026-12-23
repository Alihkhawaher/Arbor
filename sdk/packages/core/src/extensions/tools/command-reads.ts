/**
 * The commands plan mode runs: those known to look and change nothing in the project. A program, a script or a method that
 * isn't here is refused, whatever it does. Builds and tests are here: they write what git ignores. The list of what changes
 * files (./command-guard.ts) is asked first, for its reasons and for code of a language. Lists, not a shell: they stop the
 * ways models change files, not a program that hides it.
 */

import { getShellKind } from "@cline/shared";
import { commandParts, MAX_CODE_DEPTH } from "./command-guard";
import {
	type CommandPart,
	type CommandReading,
	handedOn,
	isPython,
	programName,
	unwrapped,
} from "./command-words";
import type { StructuredCommandInput } from "./schemas";

const words = (text: string) => new Set(text.split(" "));

/** Programs and what shells have built in, whatever their arguments; those `looks` knows more of are looked at there. */
const PROGRAMS = words(
	"ls dir cat type head tail less more grep egrep fgrep zgrep zcat rg ag findstr find fd wc sort uniq cut tr " +
		"nl tac rev paste join comm diff cmp fc column fold echo printf print seq pwd cd chdir pushd popd basename " +
		"dirname realpath readlink stat file du df tree which where whereis whoami id hostname uname ver vol date " +
		"cal uptime printenv locale man help info true false : test [ [[ read wait sleep export set unset shopt " +
		"local declare exit break continue shift ps top free tasklist systeminfo driverquery lsof netstat ss ping " +
		"nslookup dig host whois tracert traceroute ipconfig ifconfig md5sum sha1sum sha256sum sha512sum b2sum " +
		"cksum sum base64 od xxd hexdump strings jq yq nm objdump ldd dumpbin cloc tokei bat eza exa clear cls " +
		"title rem chcp tee sed awk gawk nawk mawk curl wget iconv zipinfo",
);
const CMDLETS = words(
	"out-string out-null out-host out-default foreach-object where-object select-object select-string " +
		"select-xml sort-object group-object measure-object measure-command compare-object format-table " +
		"format-list format-wide format-custom format-hex join-path split-path convert-path resolve-path " +
		"resolve-dnsname test-path test-connection test-netconnection test-json write-output write-host " +
		"write-error write-warning write-verbose write-debug write-information write-progress set-location " +
		"push-location pop-location set-variable new-variable clear-variable clear-host set-strictmode import-csv " +
		"import-clixml start-sleep new-timespan new-guid find-module find-package invoke-webrequest " +
		"invoke-restmethod iwr irm gci gi gc gp gpv gm gps gsv gcm gal gv gl gu gcim gwmi ghy h sls select ? % " +
		"foreach measure group compare ft fl fw fhx oh write sl cvpa rvpa ipcsv gtz gin nv sv try catch finally " +
		"switch throw param begin process end trap",
);
const METHODS = words(
	"tostring tostringinvariant replace split trim trimstart trimend substring startswith endswith contains " +
		"containskey containsvalue indexof lastindexof padleft padright toupper tolower toupperinvariant " +
		"tolowerinvariant tochararray gettype getenumerator equals compareto compare join concat format " +
		"isnullorempty isnullorwhitespace match matches ismatch escape unescape parse parseexact tryparse adddays " +
		"addhours addminutes addseconds addmonths addyears addmilliseconds subtract touniversaltime tolocaltime " +
		"tounixtimeseconds tounixtimemilliseconds readalltext readalllines readallbytes readlines exists getfiles " +
		"getdirectories enumeratefiles enumeratedirectories enumeratefilesysteminfos getfilename " +
		"getfilenamewithoutextension getextension getdirectoryname getfullpath getrelativepath getpathroot " +
		"ispathrooted combine getlastwritetime getcreationtime getattributes getstring getbytes getencoding " +
		"tobase64string frombase64string tohexstring toint32 toint64 todouble round floor ceiling truncate abs max " +
		"min pow sqrt log sum count first last where foreach toarray getvalue getenvironmentvariable getfolderpath " +
		"selectnodes selectsinglenode getelementsbytagname getattribute computehash",
);
/** What `ForEach-Object Name` may name: a method would be called. */
const PROPERTIES = words(
	"name fullname basename extension length directory directoryname lastwritetime creationtime line path " +
		"linenumber filename value key count id processname version source status displayname definition matches " +
		"parent psparentpath",
);
const SHELLS = words(
	"bash sh zsh dash ksh ash fish cmd pwsh powershell wsl eval iex invoke-expression start-process saps start",
);
const LANGUAGES = words("py node nodejs ruby perl php");
/** The names of a project's own scripts that build or test it. */
const SCRIPTS = words(
	"test tests check checks lint build typecheck type types tsc compile coverage verify",
);
const NOT_IN_SCRIPTS = words(
	"fix write update watch publish deploy release install push clean",
);

const METHOD_CALL = /(?:\.|::)([\w$"]+)\(/g;
/** What PowerShell gives on as a value: a variable, a type, a number, an operator after a bracket. */
const EXPRESSION =
	/^(?:[!$[@+,-][\s\S]*|[*/:\\]{1,2}|\d[\d.,]*(?:[kmg]b)?(?:\$[\s\S]*)?|)$/i;
/** A variable or a key; not a member of an object, which may be a file. */
const VARIABLE =
	/^(?:(?:\[[\w.[\],]+\])?\$\{?(?:(?:env|global|script|local|private):)?\w+\}?(?:\[[^\]]*\])?|[\w-]+|\[console\]::\w+)$/i;
const TYPE = /^\[[\w.[\],]+\]$/;
const SIGN = /^(?:[-+*/%]|\?\?)?=$/;
const POWERSHELL_KEYWORD = /^(?:if|elseif|else|while|until|do|default)$/i;
/** Programs of the system, and those of the project's packages, as `npx` starts them. */
const INSTALLED =
	/^(?:\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?s?bin\/[^/]+|(?:[a-z]:|\/[a-z])[\\/](?:windows|program files(?: \(x86\))?)[\\/].*|(?:\.[\\/])?node_modules[\\/]\.bin[\\/][^\\/]+)$/i;
/** `w file` in a script of sed. */
const SED_WRITES = /(?:^|[;{}\d$/])\s*[gpiI\d]*[wW]\s+\S/;

/** What a program is given besides its words. */
type Given = Pick<CommandPart, "piped" | "fed">;

/** What in a command isn't known to only read, in words for the model; undefined when all of it is. */
export function findUnknownCommand(
	command: string | StructuredCommandInput,
	shell: string,
): string | undefined {
	if (typeof command !== "string") {
		return ofProgram(
			[command.command, ...(command.args ?? [])],
			{ piped: false },
			0,
		);
	}
	const kind = getShellKind(shell);
	return within(
		command,
		kind === "powershell" || kind === "cmd" ? kind : "posix",
		0,
	);
}

function quoted(text: readonly string[]): string {
	const line = text.join(" ").replace(/\s+/g, " ").trim();
	return `\`${line.length > 80 ? `${line.slice(0, 79)}…` : line}\``;
}

function within(
	code: string,
	reading: CommandReading,
	depth: number,
): string | undefined {
	if (depth > MAX_CODE_DEPTH) {
		return "code within code";
	}
	if (reading === "cmd") {
		// Only double quotes hold words together there, and a backslash is only that.
		return within(
			code
				.replace(/\^/g, "")
				.replace(/\\/g, "/")
				.replace(/['`$#]/g, "_"),
			"posix",
			depth,
		);
	}
	if (reading === "powershell") {
		for (const [, name] of withoutTexts(code).matchAll(METHOD_CALL)) {
			if (!METHODS.has(name.toLowerCase())) {
				return `the method \`${name}\``;
			}
		}
	}
	const { parts, inner } = commandParts(code, reading);
	for (const part of parts) {
		const found = ofPart(part, reading === "powershell", depth);
		if (found) {
			return found;
		}
	}
	return firstOf(inner, (text) => within(text, reading, depth + 1));
}

function firstOf<T>(
	all: readonly T[],
	find: (one: T) => string | undefined,
): string | undefined {
	for (const one of all) {
		const found = find(one);
		if (found) {
			return found;
		}
	}
	return undefined;
}

/** PowerShell without its texts and comments. What `$( )` in a text runs is looked at by itself. */
function withoutTexts(code: string): string {
	return code
		.replace(/@(["'])\r?\n[\s\S]*?\n\1@/g, '""')
		.replace(/`[\s\S]/g, "_")
		.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, '""')
		.replace(/(?:^|\s)#.*$/gm, " ");
}

function ofPart(
	part: CommandPart,
	powershell: boolean,
	depth: number,
): string | undefined {
	let run: readonly string[] = part.words;
	if (powershell) {
		if (part.isText && !SIGN.test(run[1] ?? "")) {
			return undefined;
		}
		const value = assigned(run);
		if (typeof value === "string") {
			return `a change of \`${value}\``;
		}
		run = value;
		if (part.setsText) {
			return undefined;
		}
		while (/^return$/i.test(run[0] ?? "")) {
			run = run.slice(1);
		}
		const first = run[0] ?? "";
		const isMember =
			(part.follows || part.afterBlock) && /^\.[A-Za-z_]/.test(first);
		if (!part.called && (isMember || EXPRESSION.test(first))) {
			return undefined;
		}
		while (POWERSHELL_KEYWORD.test(run[0] ?? "")) {
			run = run.slice(1);
		}
	}
	// More words of the command the bracket stands in.
	if (part.follows && !/^(?:else|then|do)$/.test(run[0] ?? "")) {
		return undefined;
	}
	return ofProgram(run, part, depth);
}

/** The value `$x = …` gives a variable, or all the words; as a string the name of what isn't only a variable. */
function assigned(all: readonly string[]): readonly string[] | string {
	const at = all.findIndex((word) => SIGN.test(word));
	if (at === 0) {
		return all[0];
	}
	if (at === 1 || (at > 1 && /^[$[]/.test(all[0]))) {
		const names = all.slice(0, at).flatMap((word) => word.split(","));
		const other = names.find(
			(name) => name !== "" && !VARIABLE.test(name) && !TYPE.test(name),
		);
		return other ?? assigned(all.slice(at + 1));
	}
	const joined = all[0]?.match(/^([$[][^=]*?|[\w-]+)[-+*/%?]*=([\s\S]*)$/);
	if (!joined) {
		return all;
	}
	const [, name, value] = joined;
	if (!VARIABLE.test(name)) {
		return name;
	}
	return assigned(value === "" ? all.slice(1) : [value, ...all.slice(1)]);
}

function ofProgram(
	all: readonly string[],
	given: Given,
	depth: number,
): string | undefined {
	if (
		(all[0] === "for" && all[2] === "in") ||
		(all[0] === "command" && /^-[vV]$/.test(all[1] ?? ""))
	) {
		return undefined;
	}
	const run = unwrapped(all);
	// Its commands stand after a bracket that closes nothing.
	if (all.slice(0, all.length - run.length).includes("case")) {
		return "`case`";
	}
	const [first, ...args] = run;
	if (first === undefined) {
		return undefined;
	}
	if (/[\\/]/.test(first) && (!INSTALLED.test(first) || first.includes(".."))) {
		return `the project's or another folder's own program ${quoted([first])}`;
	}
	const name = programName(first).replace(/\.cmd$/, "");
	if (args.length === 1 && /^(?:--?version|--help)$/.test(args[0])) {
		return undefined;
	}
	if (SHELLS.has(name)) {
		return ofShell(name, run, given, depth);
	}
	if (isPython(name) || LANGUAGES.has(name)) {
		return ofLanguage(name, args, given, depth);
	}
	if (name === "npx" || name === "bunx") {
		const from = args.findIndex((arg) => !arg.startsWith("-"));
		return ofProgram(from === -1 ? [] : args.slice(from), given, depth);
	}
	if (name === "find") {
		for (let at = 0; at < args.length; at += 1) {
			if (!/^-(?:exec|ok)(?:dir)?$/.test(args[at])) {
				continue;
			}
			const tail = args.slice(at + 1);
			const end = tail.findIndex((arg) => arg === ";" || arg === "+");
			const nested = end === -1 ? tail : tail.slice(0, end);
			const unknown = ofProgram(nested, { piped: false }, depth);
			if (unknown) {
				return unknown;
			}
			// Seen by then: looked at twice, each `-exec find` would double the work.
			at += nested.length;
		}
	}
	const known = looks(name, args);
	return known ? undefined : quoted(known === undefined ? [name] : run);
}

/** A shell, or what else runs the code in its words. */
function ofShell(
	name: string,
	run: readonly string[],
	{ piped, fed }: Given,
	depth: number,
): string | undefined {
	const args = run.slice(1);
	const isFlag = (arg: string) =>
		arg.startsWith("-") || (name === "cmd" && arg.startsWith("/"));
	const firstWord = args.findIndex((arg) => !isFlag(arg));
	const flags = firstWord === -1 ? args : args.slice(0, firstWord);
	if (
		(name === "wsl" && !flags.every((flag) => WSL_FLAGS.has(flag))) ||
		args.some((arg) => /^-redirect/i.test(arg))
	) {
		return quoted(run);
	}
	const codes = handedOn({ words: [...run], into: [], addsTo: [], piped });
	if (codes.length === 0) {
		return flags.length === args.length && !fed ? undefined : quoted(run);
	}
	return firstOf(codes, (code) =>
		code.kind === "shell"
			? within(code.code, code.reading, depth + 1)
			: code.kind === "unseen"
				? code.how
				: undefined,
	);
}
const WSL_FLAGS = words(
	"-e --exec -- -l --list -v --verbose -q --quiet --status --version",
);

/** Code in the command itself is looked through for what writes (./command-guard.ts); a script isn't, so nobody knows it. */
function ofLanguage(
	name: string,
	args: readonly string[],
	{ piped, fed }: Given,
	depth: number,
): string | undefined {
	const python = isPython(name) || name === "py";
	const node = name === "node" || name === "nodejs";
	if (node && args.includes("--test")) {
		return undefined;
	}
	let at = 0;
	while (args[at]?.startsWith("-")) {
		const arg = args[at];
		if (python && arg === "-m") {
			return ofModule(args.slice(at + 1), depth)
				? undefined
				: quoted([name, ...args]);
		}
		const isCode = python
			? arg === "-c"
			: node
				? /^(?:-e|-p|-pe|--eval|--print|-c|--check)$/.test(arg)
				: name === "php"
					? arg === "-r"
					: /^-(?![-I]).*e$/.test(arg);
		if (isCode) {
			return undefined;
		}
		at += python && (arg === "-X" || arg === "-W") ? 2 : 1;
	}
	return at >= args.length && !piped && !fed
		? undefined
		: quoted([name, ...args]);
}

/** Whether `python -m` with this is known to only read. */
function ofModule(all: string[], depth: number): boolean {
	const module = all.at(0);
	const args = all.slice(1);
	switch (module) {
		case undefined:
		case "platform":
		case "sysconfig":
		case "site":
		case "unittest":
			return true;
		case "json.tool":
			return names(args) < 2;
		case "pip":
		case "pytest":
		case "mypy":
		case "pyright":
		case "flake8":
		case "pylint":
		case "ruff":
		case "black":
			return !ofProgram([module, ...args], { piped: false }, depth);
		default:
			return false;
	}
}

function names(args: readonly string[]): number {
	return args.filter((arg) => !arg.startsWith("-")).length;
}

/** `--fix`, `--write`, `-update`: a tool that looks through the project changes it. */
function rewrites(arg: string): boolean {
	return /^-+(?:(?:fix|write|update|bless)(?:[-=]|$)|snapshot-update)/.test(
		arg,
	);
}

function isScript(name: string): boolean {
	const [first, ...rest] = name.toLowerCase().split(/[:\-_.]/);
	return SCRIPTS.has(first) && !rest.some((word) => NOT_IN_SCRIPTS.has(word));
}

/** Whether a program only looks with these arguments. undefined: nobody knows the program. */
function looks(name: string, args: string[]): boolean | undefined {
	const any = (flags: string) => hasFlag(args, flags);
	const some = (pattern: RegExp) => args.some((arg) => pattern.test(arg));
	const first = args[0]?.toLowerCase();
	switch (name) {
		case "git":
			return git(args);
		case "foreach-object":
		case "foreach":
		case "%":
			return args.every(
				(arg) => PROPERTIES.has(arg.toLowerCase()) || EXPRESSION.test(arg),
			);
		case "find":
			return !some(/^-(?:fprint|fls)/);
		case "fd":
			return !any("-x -X --exec --exec-batch");
		case "rg":
			return !any("--pre");
		case "tree":
			return !any("-o");
		case "less":
			return !any("-o -O --log-file --LOG-FILE");
		case "date":
			return !any("-s --set");
		case "hostname":
			return args.length === 0;
		case "chcp":
			return args.length < 2;
		case "uniq":
		case "xxd":
		case "ifconfig":
			return names(args) < 2;
		case "ipconfig":
			return args.every((arg) =>
				/^\/(?:all|displaydns|allcompartments|\?)$/i.test(arg),
			);
		case "yq":
			return !any("-i --inplace");
		case "iconv":
			return !any("-o --output");
		case "sed":
			return !any("-f --file") && !some(SED_WRITES);
		case "awk":
		case "gawk":
		case "nawk":
		case "mawk":
			return !any("-f --file");
		case "curl":
			return curl(args);
		case "wget":
			return !some(/^--(?:post|method|body)/);
		case "invoke-webrequest":
		case "invoke-restmethod":
		case "iwr":
		case "irm":
			return webRequest(args);
		case "tar":
			return (
				first === "--list" || /^-?(?!.*[xcruA])[A-Za-z]*t/.test(args[0] ?? "")
			);
		case "7z":
		case "7za":
		case "7zz":
		case "7zr":
			return first === undefined || /^[ltih]$/.test(first);
		case "unzip":
			return any("-l -t -v -Z -lv");
		case "certutil":
			return first === "-hashfile" || first === "-dump";
		case "reg":
			return first === "query";
		case "schtasks":
			return first === undefined || first === "/query";
		case "tsc":
			return some(/^--noemit$/i);
		case "eslint":
		case "stylelint":
			return !args.some(rewrites) && !any("-o --output-file");
		case "pytest":
		case "jest":
		case "vitest":
		case "mypy":
		case "pyright":
		case "flake8":
		case "pylint":
		case "shellcheck":
		case "yamllint":
			return !args.some(rewrites) && !any("-u --install-types");
		case "black":
		case "rustfmt":
		case "prettier":
		case "isort":
			return (
				any("--check --diff --check-only --list-different -l -c") &&
				!any("-w --write")
			);
		case "gofmt":
			return !any("-w");
		case "make":
		case "mvn":
		case "gradle":
			return args.every((arg) =>
				arg.startsWith("-")
					? !rewrites(arg)
					: isScript(arg) ||
						/^(?:all|tasks|projects|dependencies|dependency:tree)$/.test(arg),
			);
		default:
			break;
	}
	if (Object.hasOwn(SUBCOMMANDS, name)) {
		return subcommand(name, SUBCOMMANDS[name], args);
	}
	// Windows' own cmdlets of these kinds only give something on.
	return (
		/^(?:get|convertto|convertfrom)-/.test(name) ||
		PROGRAMS.has(name) ||
		CMDLETS.has(name) ||
		undefined
	);
}

/** Whether one of the flags is there, also as `--flag=value`. */
function hasFlag(args: readonly string[], flags: string): boolean {
	const known = words(flags);
	return args.some((arg) => known.has(arg.split("=")[0]));
}

const READING_METHOD = /^(?:get|head|options)$/i;

function curl(args: string[]): boolean {
	return args.every((arg, at) => {
		if (arg.startsWith("--")) {
			return arg === "--request"
				? READING_METHOD.test(args[at + 1] ?? "")
				: !/^--(?:request=|data|form|json|upload|dump-header|cookie-jar|config|trace|etag-save|libcurl|hsts|alt-svc)/.test(
						arg,
					);
		}
		// To PowerShell it may be Invoke-WebRequest.
		if (!arg.startsWith("-") || /^-(?:met|bod|inf|outf)/i.test(arg)) {
			return !arg.startsWith("-");
		}
		// `-sd x`: a letter among others, up to one that takes the rest for its value.
		const end = arg.search(/[XHuAwmbexr]/);
		const letters = end === -1 ? arg : arg.slice(0, end);
		if (/[dFTDcK]/.test(letters)) {
			return false;
		}
		return (
			arg[end] !== "X" ||
			READING_METHOD.test(arg.slice(end + 1) || (args[at + 1] ?? ""))
		);
	});
}

function webRequest(args: string[]): boolean {
	return args.every(
		(arg, at) =>
			!/^-(?:bo|inf|form)/i.test(arg) &&
			(!/^-(?:m|me|met|meth|metho|method|cu\w*):?$/i.test(arg) ||
				READING_METHOD.test(args[at + 1] ?? "")) &&
			!/^-(?:m\w*|cu\w*):./i.test(arg),
	);
}

const NODE =
	"ls list la ll view show info outdated audit why explain prefix root search ping whoami help test t licenses run run-script config";
const PIP = "list show freeze check index inspect debug tree version help";
const PACKAGES =
	"list search show info policy status outdated deps leaves help";
const CONTAINERS =
	"ps images logs inspect version info top stats port history diff search ls";
/** The subcommands that only look. */
const SUBCOMMANDS: Record<string, string> = {
	cargo:
		"check c build b test t clippy doc tree metadata search bench fmt locate-project pkgid nextest version help",
	npm: NODE,
	pnpm: NODE,
	yarn: NODE,
	bun: NODE,
	deno: "eval check lint info test",
	pip: PIP,
	pip3: PIP,
	pipx: PIP,
	uv: PIP,
	ruff: "check format rule version",
	go: "test vet list version doc env help",
	dotnet: "build test list help",
	gem: "list search info outdated which environment help",
	composer: "show info outdated search validate why depends licenses",
	apt: PACKAGES,
	"apt-get": PACKAGES,
	"apt-cache": PACKAGES,
	dnf: PACKAGES,
	yum: PACKAGES,
	apk: PACKAGES,
	brew: PACKAGES,
	snap: PACKAGES,
	winget: PACKAGES,
	choco: PACKAGES,
	scoop: PACKAGES,
	nuget: PACKAGES,
	docker: CONTAINERS,
	podman: CONTAINERS,
	kubectl:
		"get describe logs explain version top api-resources api-versions cluster-info diff",
	rustup: "show which toolchain target component",
	gh: "pr issue run release repo workflow search status",
	ollama: "list ls show ps",
};

function subcommand(name: string, known: string, args: string[]): boolean {
	const node = SUBCOMMANDS[name] === NODE;
	// `bun -e code` is looked through like any other.
	if (name === "bun" && /^(?:-e|-p|--eval|--print)$/.test(args[0] ?? "")) {
		return true;
	}
	let at = 0;
	while (/^[-+]/.test(args[at] ?? "")) {
		const takesNext =
			/^(?:--prefix|--manifest-path|-C)$/.test(args[at]) ||
			(node && /^(?:--filter|--workspace|--cwd)$/.test(args[at]));
		at += takesNext ? 2 : 1;
	}
	if (
		(name === "uv" && args[at] === "pip") ||
		(known === CONTAINERS && args[at] === "compose")
	) {
		at += 1;
	}
	const chosen = args.at(at);
	const rest = args.slice(at + 1);
	// Without one, they say what there is.
	if (chosen === undefined) {
		return true;
	}
	const next = rest.find((arg) => !arg.startsWith("-")) ?? "";
	if (rest.some(rewrites)) {
		return false;
	}
	if (!words(known).has(chosen)) {
		return node && name !== "npm" && isScript(chosen);
	}
	if (chosen === "fmt" || chosen === "format") {
		return hasFlag(rest, "--check --diff");
	}
	if (node) {
		switch (chosen) {
			case "run":
			case "run-script":
				return (next === "" || isScript(next)) && !rest.includes("-u");
			case "test":
			case "t":
				return !rest.includes("-u");
			case "config":
				return /^(?:get|list|ls)$/.test(next);
			case "audit":
				return next !== "fix";
			default:
				return true;
		}
	}
	if (name === "go") {
		return chosen !== "env" || !hasFlag(rest, "-w -u");
	}
	if (name === "rustup") {
		return /^(?:show|which)$/.test(chosen) || next === "list";
	}
	return (
		name !== "gh" ||
		/^(?:search|status)$/.test(chosen) ||
		/^(?:view|list|diff|status|checks)$/.test(next)
	);
}

const GIT_LOOKS = words(
	"status log show diff blame annotate grep ls-files ls-tree ls-remote rev-parse rev-list describe cat-file shortlog " +
		"merge-base name-rev for-each-ref show-ref show-branch count-objects whatchanged cherry diff-tree diff-index " +
		"diff-files range-diff var version help check-ignore check-attr verify-commit verify-tag",
);
/** Of `branch` and `tag`; those of the second kind go with names, which would else be made. */
const GIT_SHOWS = words(
	"-a --all -r --remotes -v -vv --verbose --show-current --format --sort --column --no-column --color --no-color -i " +
		"--ignore-case --abbrev --no-abbrev",
);
const GIT_FILTERS =
	"-l --list --contains --no-contains --merged --no-merged --points-at";
const GIT_ASKS = "--get --get-all --get-regexp --get-urlmatch --list -l";
const GIT_SCOPES =
	"--global --local --system --worktree --show-origin --show-scope --name-only -z --null --type --includes --no-includes --default";

function git(args: string[]): boolean {
	if (args.includes("--help") || args.includes("-h")) {
		return true;
	}
	let at = 0;
	while (args[at]?.startsWith("-")) {
		const [key, value] = args[at].split("=");
		if (key === "-c") {
			// A setting can name a program that git starts.
			if (
				!/^(?:core\.quotepath=|color\.|log\.|i18n\.)/i.test(args[at + 1] ?? "")
			) {
				return false;
			}
			at += 2;
		} else if (key === "-C") {
			at += 2;
		} else if (key === "--git-dir" || key === "--work-tree") {
			at += value === undefined ? 2 : 1;
		} else if (
			/^(?:--no-pager|-P|-p|--paginate|--no-optional-locks|--literal-pathspecs|--bare|--version)$/.test(
				key,
			)
		) {
			at += 1;
		} else {
			return false;
		}
	}
	const chosen = args.at(at);
	const rest = args.slice(at + 1);
	const flags = rest
		.filter((arg) => arg.startsWith("-"))
		.map((arg) => arg.split("=")[0]);
	const named = rest.filter((arg) => !arg.startsWith("-"));
	const next = named[0] ?? "";
	const any = (list: string) => hasFlag(rest, list);
	const only = (known: ReadonlySet<string>) =>
		flags.every((flag) => known.has(flag));
	switch (chosen) {
		case undefined:
			return true;
		case "branch":
		case "tag": {
			const filters = words(GIT_FILTERS);
			// `git tag -n5`
			const counts = (flag: string) => chosen === "tag" && /^-n\d*$/.test(flag);
			return (
				flags.every(
					(flag) => GIT_SHOWS.has(flag) || filters.has(flag) || counts(flag),
				) &&
				(next === "" || any(GIT_FILTERS) || flags.some(counts))
			);
		}
		case "remote":
			return (
				only(words("-v --verbose --all --push")) &&
				/^(?:show|get-url|)$/.test(next)
			);
		case "config":
			return (
				only(words(`${GIT_SCOPES} ${GIT_ASKS}`)) &&
				(any(GIT_ASKS) ||
					/^(?:list|get)$/.test(next) ||
					(named.length === 1 && !/^(?:edit|set|unset)$/.test(next)))
			);
		case "stash":
			return next === "list" || next === "show";
		case "worktree":
		case "sparse-checkout":
			return next === "list";
		case "submodule":
			return /^(?:status|summary|)$/.test(next);
		case "reflog":
			return !/^(?:expire|delete|drop)$/.test(next);
		case "bisect":
			return next === "log" || next === "view";
		case "lfs":
			return /^(?:ls-files|status|env)$/.test(next);
		case "fetch":
			// It brings what others have; nothing here moves with it, but for `main:main`.
			return (
				!any(
					"-f --force -p --prune -P --prune-tags -u --update-head-ok --upload-pack",
				) &&
				!named.some(
					(name) =>
						name.startsWith("+") ||
						(name.includes(":") && !/:\/\/|@/.test(name)),
				)
			);
		default:
			return (
				GIT_LOOKS.has(chosen) &&
				!any("--output --open-files-in-pager -O --ext-diff --upload-pack")
			);
	}
}
