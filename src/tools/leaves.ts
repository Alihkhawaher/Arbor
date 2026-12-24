/** What a command sends out of this computer, and to where. A place is asked about once in a session; what isn't known, each time. What asks is
 * less than what goes out: a text that stands in the line is told to the user as sent, and needs no yes of its own. */

import type { Need } from "../api";
import { oneLine } from "./args";
import { isFolder, leadsFar, pathOf, shown } from "./files";
import { foldersOfGit, sharesOf, shownStep } from "./losses";
import type { Where } from "./places";
import { pushOf, read } from "./push";
import type { Step } from "./steps";
import { deploys, has, hasLetter, lists, names, NOWHERE, ofGit, programName } from "./words";

const UNKNOWN = "only the shell knows where that is";
export const SOMEWHERE = "a place only the shell knows";
const isOpen = (place: string) => /[$%`]/.test(place);

export function isThisComputer(server: string): boolean {
	const name = server.slice(server.lastIndexOf("@") + 1).toLowerCase();
	return /^(?:localhost|[^:]*\.localhost|127\.[\d.]+|0\.0\.0\.0|\[?::1\]?)(?::\d+)?$/.test(name);
}

/** An address: `https://...`, `ana@host:`, `localhost`, `10.0.0.7`. */
const ADDRESS = /\b[a-z][\w+.-]*:\/\/[^\s"'`]+|\b[\w.-]+@[\w.-]+:|(?<![\w.-])(?:localhost|(?:\d{1,3}\.){3}\d{1,3})(?![\w-])|\[[\da-f]*:[\da-f:.]*:[\da-f:.]*\]/i;
/** Their words are addresses, also without a sign of it: `curl example.com`. */
const CALLERS = /^(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|ssh|plink|s?ftp|psftp|telnet|nc|ncat|netcat|socat|ping|tnc|test-(?:net)?connection|nslookup|dig|trace(?:rt|route))$/;
/** Each address that a command names, for Secure. None: in a text that it only shows, looks for or gives to git. */
export const addressesIn = (steps: Step[]): string[] => steps.flatMap(({ name, args, pieces, before, command }) => {
	if (lists.SAYS.has(name) || lists.PATTERNS.has(name) || (name === "git" && !lists.GIT_PLACES.has(ofGit(args)[0]))) return [];
	const texts = [...before, ...pieces].map(({ text }) => text).concat(lists.LANGUAGES.has(name) ? command.texts : []);
	const bare = CALLERS.test(name) ? pieces.find(({ text, open }) => !open && !text.startsWith("-"))?.text : undefined;
	return [...texts.flatMap((text) => ADDRESS.exec(text)?.[0] ?? []), ...(bare ? [bare] : [])].map((one) => oneLine(one, 80));
});

/** `to`: all places, as the user reads them, whether they ask or not. */
export async function leavesOf(steps: Step[], where: Where): Promise<{ needs: Need[]; to: string[] }> {
	const places = new Map<string, [to: string, why: string]>();
	const unclear = new Set<string>();
	const to = new Set<string>();
	const tell = (place: string | null) => to.add(place === null || isOpen(place) ? SOMEWHERE : oneLine(place, 120));
	const add = (place: string | null, why: string, isTold = true) => {
		if (isTold) tell(place);
		if (place === null || isOpen(place)) unclear.add(`${why}: ${UNKNOWN}`);
		else places.set(place, [place, `${why}, to ${place}`]);
	};
	/** A yes for one branch is none for another: what is on `main` may go out to everybody at once. */
	const push = (address: string, branches: string[] | null, own: string | null) => {
		const place = isOpen(address) ? null : repository(address, where.session.folder);
		if (place === undefined) return;
		const read = "and everyone may be able to read what is there";
		if (place === null) add(null, "Pushes");
		else if (!branches) {
			tell(place);
			unclear.add(`Pushes to ${place}, ${read}: every branch or tag, or one that only git knows`);
		}
		else for (const branch of branches) {
			tell(`${branch} of ${place}`);
			places.set(`${place} ${branch}`, [`${branch} of ${place}`,
				`Pushes to ${branch} of ${place}${own && own !== branch ? ` (the open branch here is ${own})` : ""}, ${read}`]);
		}
	};
	const moved: string[] = []; // Addresses that remotes get in the same line: what is pushed may go there.
	const pushed: [branches: string[] | null, own: string | null][] = [];
	for (const [at, step] of steps.entries()) {
		const { name, args } = step;
		if (name === "git") {
			const [sub, rest] = ofGit(args);
			if (sub === "remote" && /^(?:add|set-url)$/.test(rest[0] ?? "")) moved.push(...rest.slice(1)
				.filter((arg) => /[:$]/.test(arg)));
			const sent = sub === "push" ? rest : /^(?:subtree|lfs)$/.test(sub) ? sentBy(rest) : null;
			if (!sent || read(sent).dry) continue;
			const folders = foldersOfGit(step);
			const all = await Promise.all(folders.map((folder) => pushOf(folder, sent, step)));
			// A repository that the line makes first isn't there yet.
			const isUnknown = ({ addresses }: (typeof all)[number], at: number) => !addresses
				|| (!addresses.length && !moved.length && (step.drift !== "" || !isFolder(folders[at])));
			if (!folders.length || all.some(isUnknown)) add(null, `\`${shownStep(step)}\` pushes`);
			for (const { addresses, branches, own } of all) {
				pushed.push([branches, own]);
				for (const address of addresses ?? []) push(address, branches, own);
			}
		} else if (deploys(name, args)) {
			const [what, folders] = deployed(step, where);
			add(folders === null ? null : what + (folders && ` in ${folders}`), `\`${shownStep(step)}\` puts something where others use it`, false);
			to.add(isOpen(what) ? SOMEWHERE : oneLine(`where \`${what}\` deploys${folders ? `, for ${folders}` : ""}`, 120));
		} else {
			let place = sentTo(name, args);
			if (place === undefined) place = givenTo(steps, at);
			if (place === undefined && sendsWhatIsRead(steps, at)) place = name === "gh" ? "api.github.com" : webPlace(args);
			if (place !== undefined) add(place, `\`${shownStep(step)}\` sends something out`);
			else if ((place = published(name, args) ?? saidTo(steps, at)) !== undefined) tell(place);
		}
	}
	// Bash's own way to do what `nc` does.
	for (const step of steps) for (const share of sharesOf(step)) tell(share);
	for (const step of steps) for (const { name } of step.command.writes) {
		const [, server] = /^\/dev\/(?:tcp|udp)\/([^/]+)\//.exec(name.text) ?? [];
		if (server && !isThisComputer(server)) tell(server.toLowerCase());
		if (server && !isThisComputer(server) && isReading(step)) add(server.toLowerCase(), `\`${shownStep(step)} > ${name.text}\` sends something out`);
	}
	for (const [branches, own] of pushed) for (const address of moved) push(address, branches, own);
	const again = (place: string, to: string): Need["again"] =>
		({ keys: [`send:${place}`], label: `for ${oneLine(to, 60)}, until this session ends`, until: "session" });
	return { to: [...to], needs: [
		...[...unclear].map((why): Need => ({ why, always: true })),
		...[...places].map(([place, [to, why]]): Need => ({ why, always: true, once: true, again: again(place, to) })),
	] };
}

/** `git subtree push -P web origin pages`, `git lfs push origin main`: as `git push` has it, where the name is always the one there. */
function sentBy(args: string[]): string[] | null {
	const from = args.indexOf("push");
	const all = args.filter((_, at) => at > from && !/^(?:-P|--prefix|-b|--branch|-m|--message|--annotate|--onto)$/.test(args[at - 1]));
	const [to, ...refs] = all.filter((arg) => !arg.startsWith("-"));
	return from < 0 ? null : [...all.filter((arg) => /^--(?:all|dry-run)$/.test(arg)), ...(to ? [to] : []), ...refs.map((ref) => (ref.includes(":") ? ref : `HEAD:${ref}`))];
}

/** `github.com/ana/hats`; undefined for a folder on this computer. */
export function repository(address: string, folder: string): string | undefined {
	const plain = address.trim().replace(/\/+$/, "").replace(/\.git$/, "");
	const url = /^([a-z][\w+.-]*):\/\/([^/]*)\/?(.*)$/i.exec(plain);
	// `git@github.com:ana/hats`, not `C:\hats`.
	const short = url ? null : /^([^/\\:]{2,}):\/?(.*)$/.exec(plain);
	const isFile = url?.[1].toLowerCase() === "file";
	if (isFile || (!url && !short)) {
		const [, , server = "", rest = ""] = url ?? [];
		const path = pathOf(folder, !isFile ? plain : server && !isThisComputer(server) ? `//${server}/${rest}` : /^[a-z]:/i.test(rest) ? rest : `/${rest}`);
		return leadsFar(path) ? path : undefined;
	}
	const [server, path] = url ? [url[2], url[3]] : [short?.[1] ?? "", short?.[2] ?? ""];
	const own = server.slice(server.lastIndexOf("@") + 1).toLowerCase().replace(/^(?:www|ssh)\.github\.com/, "github.com");
	// The port of ssh says nothing of the place.
	const name = url?.[1].toLowerCase().startsWith("http") ? own.replace(/:443$/, "") : own.replace(/:\d+$/, "");
	return isThisComputer(name) ? undefined : `${name}/${path}`;
}

/** The server of the first address in the words, else what may be one. */
function webPlace(args: string[]): string | null | undefined {
	const of = (address: string) => address.split(/[/?#]/)[0].replace(/^.*@/, "").toLowerCase();
	const whole = args.map((arg) => /^(?:--url=)?[a-z]+:\/\/(.*)$/i.exec(arg)?.[1]).find((rest) => rest !== undefined);
	const bare = whole ?? args.findLast((arg) => !/^[-@]|[={ \\]/.test(arg));
	return bare === undefined ? null : isThisComputer(of(bare)) ? undefined : of(bare);
}

/** Whether curl sends a file: `-T a`, `-F x=@a`, `-d @a`, `--json @a`. `isAny`: or a text. */
function curlSends(args: string[], isAny = false): boolean {
	const isFile = (flag: string, value: string) => {
		if (isAny) return /^(?:--(?:data.*|json|form.*|upload-file|url-query)|[TFd])$/.test(flag);
		if (flag === "--upload-file" || flag === "T") return true;
		if (flag === "--form" || flag === "F") return /=[@<]/.test(value);
		if (flag === "--data-urlencode") return /^[^=]*@/.test(value);
		return /^(?:--data|--data-binary|--data-ascii|--json|d)$/.test(flag) && value.startsWith("@");
	};
	return args.some((arg, at) => {
		const next = args[at + 1] ?? "";
		if (arg.startsWith("--")) return isFile(arg, next);
		// The first letter with a value takes the rest for it.
		const letters = /^-[^TFdoHXuAbcemwxrKDECyYzPQt]*([TFdoHXuAbcemwxrKDECyYzPQt])(.*)$/s.exec(arg);
		return letters !== null && isFile(letters[1], letters[2] || next);
	});
}

const isReading = ({ name, args, command: { calls, texts } }: Step) =>
	calls.some((call) => /read|getenv/.test(call)) || (name !== "" && !lists.MAKES.has(name) && !(name === "jq" && hasLetter(args, "n")) && !(texts.length && !args.length));

/** What gives a file's content. In a header stands rather a token by a program that is there for it: `$(gh auth token)`. */
const givesFile = (step: Step) => isReading(step) && (step.name === "" || [lists.FILES, lists.FETCHES, lists.PATTERNS].some((names) => names.has(step.name)));

/** Whether a word gives away what a command in the same line gives: `$(cat a)`, `(gc a)`, or a variable with that in it. */
function isRead(steps: Step[], at: number, text: string, isReading: (step: Step) => boolean): boolean {
	const { depth } = steps[at].command;
	const within = (at: number) => {
		for (let n = at - 1; n >= 0 && steps[n].command.depth > depth; n--) if (isReading(steps[n])) return true;
		return false;
	};
	if (/\(\)|@\{\}/.test(text) && within(at)) return true;
	return [...text.matchAll(/\$\{?(\w+)/g)].some(([, name]) => steps.slice(0, at).some((step, n) =>
		(step.command.sets.toLowerCase() === `$${name}`.toLowerCase() && (isReading(step) || within(n)))
			|| (step.before.some((word) => word.open && word.text.startsWith(`${name}=`)) && within(n))));
}

/** Whether the body, a header or the sign-in of a web request is what another command of the line read. */
function sendsWhatIsRead(steps: Step[], at: number): boolean {
	const { name, pieces, args, command } = steps[at];
	const isCmdlet = /^(?:iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(name);
	const isApi = name === "gh" && args[0] === "api";
	if (!isCmdlet && !isApi && !/^(?:curl|wget)$/.test(name)) return false;
	const body = isCmdlet ? /^-(?:b(?:o(?:d|dy)?)?|form)(?::|$)/i : isApi ? /^(?:-[fF]|--(?:raw-)?field|--input)/
		: /^(?:-[A-Za-z]*[dF]|--(?:data|json|form|post-data|body-data).*)/;
	const head = isCmdlet ? /^-he\w*(?::|$)/i : /^(?:-[A-Za-z]*[Hu]|--(?:proxy-)?(?:header|user)(?:=.*)?)$|^-[Hu]/;
	const isAfter = (flag: RegExp, n: number) => [args[n], args[n - 1]].some((arg) => flag.test(arg ?? ""));
	if (pieces.some(({ open, text }, n) => open && ((isAfter(body, n) && isRead(steps, at, text, isReading))
		|| (isAfter(head, n) && isRead(steps, at, text, givesFile))))) return true;
	if (!isCmdlet || !command.fed || !args.some((arg) => /^(?:post|put|patch)$/i.test(arg))) return false;
	for (let n = at; n > 0 && steps[n].command.before === "|"; n--) if (isReading(steps[n - 1])) return true;
	return false;
}

/** The options of these that take a value, by their letters. */
const VALUED: Record<string, string> = { ssh: "BbcDEeFIiJLlmOopPQRSWw", nc: "eIiOPpqsTVwXx" };
const wordOf = ({ command }: Step) => command.words[0]?.text ?? "";
/** Whether what comes through a `|` was read, by any part before it: `cat a | gzip | ssh ...`, `echo "$(cat a)" | ssh ...`, `(cat a; ls) | ssh ...`. */
function isPiped(steps: Step[], at: number): boolean {
	const reads = (step: Step, n: number) => (isReading(step) && step.name !== "yes" && wordOf(step) !== "for")
		|| step.pieces.some(({ open, text }) => open && isRead(steps, n, text, isReading));
	for (let n = at; n > 0 && steps[n].command.before === "|"; n--) {
		// Where a loop or a `{` began isn't known here.
		const from = /^(?:\}|done|fi|esac)$/.test(wordOf(steps[n - 1])) ? 0 : steps.findLastIndex(({ command }, k) => k < n && command.depth <= steps[n].command.depth) + 1;
		if (steps.slice(Math.min(from, n - 1), n).some((step, k) => reads(step, Math.min(from, n - 1) + k))) return true;
	}
	return false;
}

/** The computer that `ssh` or `nc` gives a file to: from its input, or with `ssh` in the words of the command there. Undefined when it gives none. `isAny`: also what is no file, such as a script in the line. */
function givenTo(steps: Step[], at: number, isAny = false): string | null | undefined {
	const { name, args, pieces, command, before } = steps[at];
	const kind = /^(?:ssh|plink)$/.test(name) ? "ssh" : /^(?:nc|ncat|netcat)$/.test(name) ? "nc" : "";
	if (!kind) return undefined;
	let to = 0;
	let flags = "";
	for (; /^-./.test(args[to] ?? ""); to++) {
		const [, letters, value, rest] = new RegExp(`^-(?!-)([^${VALUED[kind]}]*)([${VALUED[kind]}]?)(.*)$`, "s").exec(args[to]) ?? [];
		flags += letters ?? (args[to] === "--listen" ? "l" : "");
		if (value && !rest) to++;
	}
	const isXargs = before.some(({ text }) => programName(text) === "xargs"); // It gets the input, and makes words of it.
	const isGiven = !(kind === "ssh" && flags.includes("n")) && ((command.fromInner && isRead(steps, at, "()", isReading)) || command.reads.some(({ text }) => !NOWHERE.test(text)) || (!isXargs && isPiped(steps, at)));
	const isFed = isAny && !flags.includes("n") && !isXargs && !command.reads.some(({ text }) => NOWHERE.test(text)) && (command.before === "|" || command.texts.length > 0 || command.fed);
	if (!isGiven && !isFed && !(kind === "ssh" && pieces.slice(to + 1).some(({ open, text }) => open && isRead(steps, at, text, givesFile)))) return undefined;
	if (kind === "nc" && /[lUz]/.test(flags)) return flags.includes("l") ? "whoever connects to this computer" : undefined;
	const server = args[to];
	return server === undefined || isThisComputer(server) ? undefined : isOpen(server) ? null : hostOf(server);
}

/** Where a program puts something for others to read or take, which asks for another reason or not at all: undefined when it doesn't. */
function published(name: string, args: string[]): string | undefined {
	const [one = "", two = ""] = names(args);
	if (has(args, "--dry-run --help --version")) return undefined;
	const isPublish = one === "publish" || (/^(?:run|run-script|npm)$/.test(one) && two === "publish");
	if (/^(?:npm|pnpm|yarn|bun|lerna|changeset)$/.test(name) ? isPublish : /^(?:semantic-release|release-it|np)$/.test(name)) return "the registry of npm";
	if (/^(?:poetry|uv|hatch|flit)$/.test(name) ? isPublish : name === "twine" && one === "upload") return "the registry of Python packages";
	if (/^(?:cargo|vsce|ovsx)$/.test(name) && isPublish) return `the registry of ${name}`;
	if (/^(?:gem|nuget)$/.test(name) ? one === "push" : name === "dotnet" && one === "nuget" && two === "push") return `the registry of ${name === "gem" ? "gem" : "nuget"}`;
	if (name !== "gh") return undefined;
	if (one === "release" && /^(?:create|edit|upload)$/.test(two)) return "the releases on GitHub";
	return (/^(?:pr|issue)$/.test(one) && /^(?:create|new|comment|edit|review)$/.test(two)) || (one === "repo" && /^(?:create|new|edit)$/.test(two)) || (/^(?:secret|variable)$/.test(one) && two === "set")
		|| (one === "api" && args.some((arg) => /^(?:-[fF]|--(?:raw-)?field|--input)/.test(arg))) ? "GitHub" : undefined;
}

/** Where a text goes that stands in the line itself, or what another command gives. */
function saidTo(steps: Step[], at: number): string | null | undefined {
	const { name, args, command } = steps[at];
	if (/^(?:iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(name) ? args.some((arg) => /^-(?:b(?:o(?:d|dy)?)?|form|inf\w*)(?::|$)/i.test(arg)) || command.fed && args.some((arg) => /^(?:post|put|patch)$/i.test(arg))
		: name === "curl" ? curlSends(args, true) : name === "wget" && args.some((arg) => /^--(?:post|body)-(?:data|file)/.test(arg))) return webPlace(args);
	return givenTo(steps, at, true);
}

const hostOf = (name: string) => name.replace(/^[a-z]+:\/\//i, "").split(/[:/]/)[0].replace(/^.*@/, "").toLowerCase();

/** Where a program sends files: null when nobody knows, undefined when it sends none. */
function sentTo(name: string, args: string[]): string | null | undefined {
	if (has(args, "--dry-run --help")) return undefined;
	const words = names(args);
	const [one = "", two = ""] = words;
	const last = words.length > 1 ? (words.at(-1) as string) : "";
	const isElsewhere = (to: string) => /^[^/\\:]{2,}:/.test(to) && !isThisComputer(hostOf(to));
	switch (name) {
		case "curl": return curlSends(args) ? webPlace(args) : undefined;
		case "wget": return args.some((arg) => /^--(?:post|body)-file/.test(arg)) ? webPlace(args) : undefined;
		case "iwr": case "irm": case "invoke-webrequest": case "invoke-restmethod":
			return args.some((arg) => /^-(?:inf|form)/i.test(arg)) ? webPlace(args) : undefined;
		case "scp": case "pscp": case "rsync": return isOpen(last) ? null : isElsewhere(last) ? hostOf(last) : undefined;
		case "sftp": case "psftp": return words.length && !isThisComputer(hostOf(words.at(-1) as string))
			? hostOf(words.at(-1) as string) : undefined;
		case "rclone": return /^(?:copy|copyto|sync|move|moveto|rcat)$/.test(one) && isElsewhere(last) ? last : undefined;
		case "aws": case "gsutil": case "gcloud":
			return words.slice(0, 3).some((word) => /^(?:cp|mv|r?sync)$/.test(word)) ? /^(?:s3|gs):\/\/[^/]+/.exec(last)?.[0] : undefined;
		case "docker": case "podman": case "docker-compose": {
			if (/^build/.test(one) && args.includes("--push")) return `the registry of ${name} ${one}`;
			if ((one === "compose" || name === "docker-compose") && words.includes("push")) return `the registry of ${name}`;
			return one === "push" || (/^(?:image|manifest)$/.test(one) && two === "push") ? image(last) : undefined;
		}
		case "gh": {
			if (one === "gist" && /^(?:create|edit)$/.test(two)) return "gist.github.com";
			return one === "release" && two === "upload" ? "the releases on GitHub" : undefined;
		}
		default: return undefined;
	}
}

/** `docker.io/ana/hats` for `ana/hats:2`. */
function image(name: string): string | undefined {
	const whole = name.replace(/@.*$/, "").replace(/:[^/:]*$/, "");
	const [server] = whole.split("/");
	if (whole.includes("/") && /[.:]|^localhost$/.test(server)) return isThisComputer(server) ? undefined : whole;
	return `docker.io/${whole}`;
}

/** `vercel --prod` and `web`: the program with the words that say to where, and the folder it does it for: "" for the session's, null when only the shell knows. */
function deployed({ name, args, at }: Step, { session }: Where): [what: string, folder: string | null] {
	const said = args.flatMap((arg, n) => {
		if (/^deploy(?:$|[:-])/.test(arg)) return [arg];
		if (!lists.TO.has(arg.split("=")[0])) return [];
		const next = args[n + 1];
		const words = arg.includes("=") || next === undefined || next.startsWith("-") ? [arg] : [arg, next];
		// `-e KEY=value`: what a variable holds is no place, and may be a secret.
		return /^(?:-e|--env)\b/.test(arg) ? words.map((word) => word.replace(/^((?:--env=|-e=)?[a-z_]\w*)=.*$/is, "$1")) : words;
	});
	const folders = at.map((folder) => shown(session.folder, folder)).join(" or ");
	return [[name, ...said].join(" "), at.length ? (folders === "." ? "" : folders) : null];
}
