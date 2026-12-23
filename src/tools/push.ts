/** Where a `git push` goes, and which branches it moves there, as far as its words and the repository's settings tell. */

import { ask } from "./git";

const isOpen = (name: string) => /[$%`]/.test(name);
const line = async (at: string, ...args: string[]) => (await ask(at, ...args))?.split("\n")[0].trim() || null;
const branchAt = (at: string) => line(at, "symbolic-ref", "--short", "--quiet", "HEAD");
const setting = (at: string, name: string) => line(at, "config", "--get", name);

/** Of what follows `git push`: where to, which refs, and whether it sends more than it names. */
function read(args: string[]): { to: string | null; specs: string[]; wide: boolean } {
	const push = { to: null as string | null, specs: [] as string[], wide: false };
	for (let at = 0; at < args.length; at++) {
		const arg = args[at];
		if (/^(?:-o|--push-option|--receive-pack|--exec)$/.test(arg)) at++;
		else if (arg === "--repo") push.to = args[++at] ?? null;
		else if (arg.startsWith("--repo=")) push.to = arg.slice(7);
		else if (/^--(?:all|branches|mirror|tags)$/.test(arg)) push.wide = true;
		else if (arg.startsWith("-")) continue;
		else if (push.to === null) push.to = arg;
		else push.specs.push(arg);
	}
	return push;
}

/** The remote's name, or the address given instead of one. */
export async function remoteOf(at: string, args: string[]): Promise<string | null> {
	const { to } = read(args);
	if (to !== null) return isOpen(to) ? null : to;
	const branch = await branchAt(at);
	const ofBranch = (key: string) => (branch ? setting(at, `branch.${branch}.${key}`) : null);
	return (await ofBranch("pushRemote")) ?? (await setting(at, "remote.pushDefault")) ?? (await ofBranch("remote")) ?? "origin";
}

/** All the addresses it sends to; none when there is no such remote. Null: nobody knows. */
export async function addressesOf(at: string, args: string[]): Promise<string[] | null> {
	const remote = await remoteOf(at, args);
	if (remote === null) return null;
	const answer = await ask(at, "remote", "get-url", "--push", "--all", remote);
	if (answer) return answer.split("\n").map((line) => line.trim()).filter(Boolean);
	return /[:/\\]/.test(remote) ? [remote] : [];
}

/** The branches it moves there; null when nobody knows which. */
export async function branchesOf(at: string, args: string[], remote: string): Promise<string[] | null> {
	const { specs, wide } = read(args);
	if (wide || specs.some((spec) => isOpen(spec) || spec.includes("*"))) return null;
	const own = await branchAt(at);
	if (!specs.length) {
		if ((await setting(at, `remote.${remote}.push`)) || (await setting(at, "push.default")) === "matching") return null;
		const there = await line(at, "rev-parse", "--abbrev-ref", "@{push}");
		const branch = there?.startsWith(`${remote}/`) ? there.slice(remote.length + 1) : own;
		return branch ? [branch] : null;
	}
	const all = specs.map((spec) => spec.slice(spec.lastIndexOf(":") + 1))
		.map((to) => (to === "HEAD" || to === "@" ? own : to.replace(/^refs\/heads\//, "")));
	return all.includes(null) ? null : (all as string[]);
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
