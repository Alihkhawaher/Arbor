/** What programs are and do, by their names. The lists are in `words.json`, and what each is for in `README.md`. */

import WORDS from "./words.json";

export const set = (words: string) => new Set(words.split(/\s+/).filter(Boolean));

/** By names that others give: `constructor` is none of them. */
const table = <Kind>(of: object): Record<string, Kind> => Object.assign(Object.create(null), of);

/** A program's name without folders and `.exe`, in small letters. */
export const programName = (word: string) =>
	(/([^/\\]*?)(?:\.(?:exe|cmd|bat|ps1))?$/.exec(word.slice(-200).toLowerCase()) as RegExpExecArray)[1];

type Lists = Record<keyof typeof WORDS.lists, Set<string>>;
export const lists = Object.fromEntries(Object.entries(WORDS.lists).map(([name, words]) => [name, set(words)])) as Lists;
for (const word of lists.RUNNERS) lists.LAUNCHERS.add(word);
for (const word of [...lists.DELETERS, ...lists.EMPTIERS]) lists.LOSING.add(word);
export const { SHELLS, LANGUAGES, RUNNERS, LAUNCHERS, RESERVED, DELETERS, EMPTIERS, FORGETS, COPIES, WRITES, GOES, LOSING, FETCHES } = lists;
const { DATABASES, EMPTIES, VALUED, VERCEL_LOOKS } = lists;
/** By program: its options with a value, and how many words it wants for itself. */
export const STARTERS = table<[values: string, own: number]>(WORDS.STARTERS);
export const RUNS_OF = table<string>(WORDS.RUNS_OF);

/** By what starts a package's program: the words before that one. None: it follows at once. */
export const LEADS = table<Set<string>>(Object.fromEntries(Object.entries(WORDS.LEADS).flatMap(([names, verbs]) =>
	names.split(" ").map((name) => [name, set(verbs)]))));
/** A package's program, where its name is another. */
export const OTHER_NAMES = table<string>(WORDS.OTHER_NAMES);

/** A whole disk or a part of one: what is written there takes the place of all that is on it. */
export const DEVICE = /^(?:\/dev\/(?:[shv]d[a-z]|xvd|nvme|r?disk|mmcblk|dm-|md\d|mapper\/)|[\\/]{2}[.?][\\/](?:physicaldrive|harddisk|[a-z]:$))/i;
/** What is written there is kept nowhere. */
export const NOWHERE = /^(?:nul:?|\$null|\/dev\/(?:null|tty|stderr|stdout|fd\/\d))$/i;

const EMPTIES_TABLE =
	/\bdropDatabase\s*\(|\bdrop\s+(?:table|database|schema)\b|\btruncate\s+table\b|(?:^|;)\s*truncate\s+[a-z_"`[]|\bdelete\s+from\s+[^\s;"']+\s*(?:[;"']|$)/i;

/** A delete in the code of a language, or in a shell's within it. */
export const DELETE_CALL =
	/(?:\.|::)(?:delete\w*|rm(?:sync|tree|dir\w*)?|unlink\w*|remove_(?:file|dir\w*)|removedirs)\s*\(|\bos\.remove\b|\b(?:rm|rmdir|del|rd)\s+[-/\\\w"'.~*{[$%@]|\bremove-item\b|\bfs\.truncate/i;
/** In a language's code: it writes a file. */
export const WRITE_CALL = /write(?:_?file|_text|_bytes|all\w)\w{0,40}\s*\(|\bopen\s*\([^)]{0,200},\s*(?:mode\s*=\s*)?["'][wax]|\b(?:rename|copyFile|move|copy2?|copytree)\w*\s*\(/i;

/** The words that are neither options nor the values of those that have one before a subcommand. */
export function names(args: string[]): string[] {
	const names: string[] = [];
	for (let at = 0; at < args.length; at++) {
		if (!args[at].startsWith("-")) names.push(args[at]);
		else if (VALUED.has(args[at])) at++;
	}
	return names;
}

export const has = (args: string[], options: string) => {
	const wanted = set(options);
	return args.some((arg) => wanted.has(arg));
};
/** Whether one of `-xyz` is this letter. */
export const hasLetter = (args: string[], letter: string) => args.some((arg) => /^-[^-]/.test(arg) && arg.includes(letter));
const starts = (args: string[], start: string) => args.some((arg) => arg.startsWith(start));
export const isOnlyTold = (args: string[]) => starts(args, "--dry-run") || has(args, "--help --version");

/** A git command's subcommand and what follows it. */
export function ofGit(args: string[]): [sub: string, args: string[]] {
	let at = 0;
	while (args[at]?.startsWith("-")) at += /^(?:-c|-C|--git-dir|--work-tree|--namespace|--exec-path)$/.test(args[at]) ? 2 : 1;
	return [args[at]?.toLowerCase() ?? "", args.slice(at + 1)];
}

/** A push that takes away what others have, with no lease to keep what isn't known here. */
export const isForced = (args: string[]) =>
	hasLetter(args, "f") || hasLetter(args, "d") || has(args, "--force --delete --mirror --prune")
		|| args.some((arg) => /^[+:]./.test(arg));

/** By a program's name: whether nobody can call back what it does with these words. */
type Test = (args: string[], one: string, two: string, words: string[]) => boolean;
const publishes: Test = (_, one, two) =>
	/^(un)?publish$/.test(one) || (/^(run|run-script|npm)$/.test(one) && /^(un)?publish$/.test(two));
const deletesOne: Test = (_, one) => one === "delete";
const destroys: Test = (_, one, two) => one === "destroy" || two === "destroy";
const inCloud: Test = (args, one, two, words) =>
	words.slice(0, 5).some((word) => /^(delete|terminate|purge)/.test(word))
		|| (one === "s3" && (/^r[mb]$/.test(two) || args.includes("--delete")));
const FINAL: Record<string, Test> = {
	"npm pnpm yarn bun cargo poetry uv hatch flit lerna changeset vsce ovsx": publishes,
	"semantic-release release-it np": () => true,
	twine: (_, one) => one === "upload",
	"gem nuget": (_, one) => one === "push",
	dotnet: (_, one, two) => one === "nuget" && /^(push|delete)$/.test(two),
	gh: (args, one, two) => {
		const value = (option: string) => args[args.indexOf(option) + 1 || args.length]?.toLowerCase();
		const what = `${one} ${two}`;
		if (one === "api") return args.includes("-XDELETE") || value("-X") === "delete" || value("--method") === "delete";
		if (what === "release create") return !has(args, "--draft -d"); // Only its writers see a draft.
		if (what === "release edit") return value("--draft") === "false" || args.includes("--draft=false");
		if (what === "repo create") return args.includes("--public");
		if (what === "repo edit") return value("--visibility") === "public";
		return what === "pr merge" ? !args.includes("--disable-auto")
			: /^(?:(?:release|repo|issue) delete|release delete-asset)$/.test(what);
	},
	"format format.com": (args) => /^[a-z]:$/i.test(args[0] ?? ""),
	"diskpart format-volume clear-disk initialize-disk blkdiscard pvremove vgremove lvremove mkswap": () => true,
	diskutil: (_, __, ___, words) => words.slice(0, 2).some((word) => /^(?:erase|delete|reformat|partition|zero|random|secureerase)/i.test(word)),
	wipefs: (args) => hasLetter(args, "a") || hasLetter(args, "o") || has(args, "--all --offset"),
	sgdisk: (args) => args.some((arg) => arg.startsWith("-") && !/^-(?:[bDEFfiLOPpvV]|-(?:backup|display|end|first|info|list|pretend|print|verify))/.test(arg)),
	parted: (_, __, ___, words) => words.some((word) => /^(?:mk|rm$|resize|rescue$|set$|name$)/.test(word)),
	"fdisk gdisk cfdisk sfdisk": (args) => !has(args, "-l --list -d --dump -J --json -s -v -V"),
	cryptsetup: (_, one) => /^(?:luksformat|lukserase|erase|reencrypt)$/i.test(one),
	nvme: (_, one) => /^(?:format|sanitize)$/.test(one),
	"kubectl vssadmin wbadmin wrangler": deletesOne,
	helm: (_, one) => /^(uninstall|delete)$/.test(one),
	"terraform tofu pulumi cdk fly flyctl zfs zpool": destroys,
	vercel: (_, one) => /^(rm|remove)$/.test(one),
	"heroku netlify": (_, one) => /(destroy|delete)$/.test(one),
	"aws az gcloud": inCloud,
	gsutil: (_, one) => /^r[mb]$/.test(one),
	prisma: (args, one, two) => (one === "migrate" && two === "reset") || has(args, "--force-reset --accept-data-loss"),
};
/** The same for what is gone from this computer, whatever its names say. */
const volumes: Test = (args, _, __, words) => words.includes("down") && has(args, "-v --volumes");
const GONE: Record<string, Test> = {
	"git-filter-repo git-filter-branch clear-recyclebin": () => true,
	"docker podman": (args, one, two, words) =>
		one === "rm" || (one === "compose" && volumes(args, one, two, words)) || (one === "system" && two === "prune") ||
		(!/^(builder|buildx|image|compose)$/.test(one) && /^(prune|rm|remove)$/.test(two)),
	"docker-compose": volumes,
	reg: (_, one) => one.toLowerCase() === "delete",
};

/** Of those it puts something where others get it, and takes nothing away. */
const SENT: Record<string, Test> = {
	"npm pnpm yarn bun cargo poetry uv hatch flit lerna changeset vsce ovsx": (_, one, two) => ![one, two].includes("unpublish"),
	"semantic-release release-it np twine gem nuget": () => true,
	dotnet: (_, __, two) => two === "push",
	gh: (_, one, two) => one !== "api" && !two.startsWith("delete"),
};

const byName = (table: Record<string, Test>) =>
	new Map(Object.entries(table).flatMap(([names, test]) => names.split(" ").map((name) => [name, test])));
const [final, gone, sent] = [byName(FINAL), byName(GONE), byName(SENT)];
const test = (tests: Map<string, Test>, name: string, args: string[]) => {
	const words = names(args);
	return tests.get(name)?.(args, words[0] ?? "", words[1] ?? "", words) ?? false;
};
export const isFinal = (name: string, args: string[]) => (test(final, name, args) || /^(?:mkfs|newfs)/.test(name)) && !isOnlyTold(args);
export const isSent = (name: string, args: string[]) => test(sent, name, args);
export const isGone = (name: string, args: string[]) => test(gone, name, args)
	|| (name.startsWith("remove-") && !DELETERS.has(name) && !FORGETS.has(name));

/** Whether a database loses a table or more. `text`: the whole line, as it gets its words from the command before it, too. */
export function empties(name: string, args: string[], text: string): boolean {
	if (EMPTIES.has(name) || args.some((arg) => EMPTIES.has(arg.toLowerCase()))) return true;
	if (DATABASES.has(name)) return EMPTIES_TABLE.test(text);
	const handsOn = LAUNCHERS.has(name) || LANGUAGES.has(name)
		|| /^(docker|docker-compose|podman|kubectl|wrangler|turso|bq)$/.test(name);
	return handsOn && args.some((arg) => EMPTIES_TABLE.test(arg));
}

const isDeploy = (script = "") => /^deploy(?:$|[:-])/.test(script);
const DEPLOYS = byName({
	vercel: (_, one) => !VERCEL_LOOKS.has(one),
	"netlify firebase serverless sls cdk sam eb": (_, one) => one === "deploy",
	wrangler: (_, one, two) => /^(deploy|publish)$/.test(one) || (one === "pages" && /^(deploy|publish)$/.test(two)),
	"fly flyctl": (_, one) => /^(deploy|launch)$/.test(one),
	"terraform tofu": (_, one) => one === "apply",
	"pulumi railway": (_, one) => one === "up",
	kubectl: (_, one) => /^(apply|create|replace)$/.test(one),
	helm: (_, one) => /^(install|upgrade)$/.test(one),
	gcloud: (_, __, ___, words) => words.slice(0, 4).includes("deploy"),
	az: (_, one, two) => /^(webapp|functionapp|containerapp)$/.test(one) && /^(up|deploy|deployment)$/.test(two),
	heroku: (_, one) => /^container:(push|release)$/.test(one),
	"surge gh-pages": () => true,
	"npm yarn bun pnpm": (_, one, two) => isDeploy(/^run(-script)?$/.test(one) ? two : one),
	"make just task": (_, __, ___, words) => words.some(isDeploy),
});
/** Whether it is known what this program can't call back. */
export const isKnown = (name: string) => final.has(name) || DEPLOYS.has(name);
export const deploys = (name: string, args: string[]) => test(DEPLOYS, name, args) && !isOnlyTold(args) && !has(args, "-h -v");
