/** Where a `git push` goes, and which branches it moves there, as far as its words and the repository's settings tell. */

import { ask } from "./git";
import { OPEN_BRANCH, type Step } from "./steps";

export interface Push {
	remote: string | null; // Its name, or the address given instead of one.
	addresses: string[] | null; // All that it sends to. None: there is no such remote.
	branches: string[] | null; // As they are called there. Null: more than one can name, or only git knows.
	own: string | null; // The branch that is open.
}

const NOTHING: Push = { remote: null, addresses: null, branches: null, own: null };
const isOpen = (name: string) => /[$%`]/.test(name);
const lines = async (at: string, ...args: string[]) => (await ask(at, ...args))?.split("\n").map((line) => line.trim()).filter(Boolean) ?? [];
const line = async (at: string, ...args: string[]) => (await lines(at, ...args))[0] ?? null;
const plain = (ref: string) => ref.replace(/^\+/, "").replace(/^(?:refs\/)?heads\//, "").replace(/^refs\/tags\//, "tag ");

/** Of what follows `git push`: where to, which refs, whether it sends more than it names, and whether it only tells. */
export function read(args: string[]) {
	const push = { wide: false, dry: false, deletes: false };
	const words: string[] = [];
	let to: string | null = null;
	for (let at = 0; at < args.length; at++) {
		const arg = args[at];
		if (arg === "--") {
			words.push(...args.slice(at + 1));
			break;
		}
		if (!/^-./.test(arg)) words.push(arg);
		else if (/^--(?:push-option|receive-pack|exec|recurse-submodules)$/.test(arg)) at++;
		else if (arg === "--repo") to = args[++at] ?? null;
		else if (arg.startsWith("--repo=")) to = arg.slice(7);
		else if (/^--(?:all|branches|mirror|tags)$/.test(arg)) push.wide = true;
		else if (/^--(?:no-)?dry-run$/.test(arg)) push.dry = arg === "--dry-run";
		else if (arg === "--delete") push.deletes = true;
		else if (!arg.startsWith("--")) {
			// `-o` takes the rest, or the next word: `-on` is no dry run.
			const [, letters, takes, rest] = /^-([^o]*)(o?)(.*)$/s.exec(arg) as RegExpExecArray;
			push.dry ||= letters.includes("n");
			push.deletes ||= letters.includes("d");
			if (takes && !rest) at++;
		}
	}
	const specs = words.slice(1).flatMap((word, n, all) => (all[n - 1] === "tag" ? [`refs/tags/${word}`] : word === "tag" && n + 1 < all.length ? [] : [word]));
	return { ...push, to: words[0] ?? to, specs };
}

/** What `git -c` sets for this one command, as words for git; null when it can't be told. */
function settingsIn(args: string[]): string[] | null {
	const all: string[] = [];
	for (let at = 0; args[at]?.startsWith("-"); at++) {
		if (/^--(?:git-dir|namespace|config-env)/.test(args[at])) return null;
		if (args[at] === "-C") at++;
		if (args[at] !== "-c") continue;
		const setting = args[++at] ?? "";
		if (isOpen(setting) || /^include/i.test(setting)) return null;
		if (/^(?:push|remote|branch|url)\./i.test(setting)) all.push("-c", setting);
	}
	return all;
}

/** `args`: what follows `push` in this step. */
export async function pushOf(at: string, args: string[], step: Pick<Step, "args" | "before" | "drift">): Promise<Push> {
	const { to, specs, wide, deletes } = read(args);
	const given = settingsIn(step.args);
	if (!given || step.drift === "settings" || step.before.some(({ text }) => /^GIT_/.test(text)) || isOpen(to ?? "")) return NOTHING;
	const settings = (name: string) => lines(at, ...given, "config", "--get-all", name);
	const setting = async (name: string) => (await settings(name)).at(-1) ?? null; // The last one counts.
	const own = step.drift ? null : await line(at, "symbolic-ref", "--short", "--quiet", "HEAD");
	const ofOwn = async (key: string) => (own ? setting(`branch.${own}.${key}`) : null);
	const remote = to ?? (await ofOwn("pushRemote")) ?? (await setting("remote.pushDefault")) ?? (await ofOwn("remote"))
		?? (step.drift ? null : "origin");
	if (!remote) return NOTHING;

	const addressesOf = async () => {
		const known = await lines(at, ...given, "remote", "get-url", "--push", "--all", remote);
		if (known.length) return known;
		// `remote` knows only those of the repository itself.
		const [push, plain] = [await settings(`remote.${remote}.pushurl`), await settings(`remote.${remote}.url`)];
		const all = push.length ? push : plain.length ? plain : /[:/\\]/.test(remote) ? [remote] : [];
		return Promise.all(all.map(async (url) => (await line(at, ...given, "ls-remote", "--get-url", url)) ?? url));
	};
	const kind = await setting("push.default");
	const rules = await settings(`remote.${remote}.push`);
	const follows = async (branch: string) => {
		if (!/^(?:upstream|tracking)$/.test(kind ?? "")) return branch;
		if (step.drift) return null; // `git checkout -b a origin/main` says it only as it runs.
		// Only with a remote of its own, whichever that is, and only when it is one.
		const [there, ...more] = (await setting(`branch.${branch}.remote`)) ? await settings(`branch.${branch}.merge`) : [];
		return there && !more.length ? plain(there) : branch;
	};
	/** Where a ref goes; `rules`: those of the settings that say where one without a ":" does. */
	const target = async (given: string, rules: string[]): Promise<string | null> => {
		const spec = own ? given.replace(OPEN_BRANCH, () => own) : given;
		if (isOpen(spec) || /[*^]/.test(spec)) return null;
		const [from, to] = spec.split(/:(?=[^:]*$)/);
		// `a:HEAD` is whatever branch is open there.
		if (to !== undefined) return !to || /^(?:HEAD|@)$/.test(to) ? null : plain(to);
		const name = plain(from);
		if (deletes) return name;
		const isHead = /^(?:HEAD|@)$/.test(name);
		for (const rule of rules) {
			const [source] = rule.split(":");
			if (source.includes("*")) return null;
			if (plain(source) === name && rule.includes(":")) return target(rule, []);
		}
		if (isHead || name.startsWith("tag ")) return isHead ? own : name;
		const isThere = async (kind: string) => (await line(at, "rev-parse", "--verify", "--quiet", `refs/${kind}/${name}`)) !== null;
		if (!(await isThere("heads")) && (await isThere("tags"))) return `tag ${name}`;
		return spec.startsWith("+") ? name : follows(name);
	};
	const branchesOf = async () => {
		if (wide || (!specs.length && kind === "matching" && !rules.length) || (await setting(`remote.${remote}.mirror`)) === "true") return null;
		const all = specs.length ? await Promise.all(specs.map((spec) => target(spec, rules)))
			: rules.length ? await Promise.all(rules.map((rule) => target(rule, []))) : [own && (await follows(own))];
		return all.includes(null) ? null : [...new Set(all as string[])];
	};
	const [addresses, branches] = await Promise.all([addressesOf(), branchesOf()]);
	return { remote, addresses, branches, own };
}

/** The commit a branch had there when this repository last heard of it. */
export const known = (at: string, remote: string, branch: string) =>
	line(at, "rev-parse", "--verify", "--quiet", `refs/remotes/${remote}/${branch}`);

/** The branch others start from, as far as this repository knows its remote. */
export async function defaultBranch(at: string, remote: string): Promise<string | null> {
	const within = `refs/remotes/${remote}/`;
	const head = await line(at, "symbolic-ref", "--quiet", `${within}HEAD`);
	if (head?.startsWith(within)) return head.slice(within.length);
	for (const name of ["main", "master"]) if (await known(at, remote, name)) return name;
	return null;
}
