/** Which of a command's parts make something public: a push, a package, a release, a repository that everybody may see from then on. */

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { SessionInfo } from "../../api";
import { request } from "../../net";
import { ask } from "../git";
import { published, repository, sentBy } from "../leaves";
import { foldersOfGit } from "../losses";
import { pushOf, read } from "../push";
import { filesOf, OPEN_BRANCH, type Step } from "../steps";
import { has, hasLetter, isFinal, names, ofGit } from "../words";
import { ALL, type Open } from "./commits";

export interface Leaving {
	/** Commits, as `git rev-list` takes them. None: the folder is no repository yet. */
	commits: { top: string; words: string[] }[];
	open: { top: string; open: Open }[]; // What the same line commits first: that isn't there yet when it is looked at.
	fresh: string[]; // Folders that the same line makes a repository of.
	packages: { top: string | null; folder: string; program: string }[];
	files: { folder: string; name: string }[]; // Of a release.
	texts: string[]; // Out of the command itself: the message of a commit, the text of a release.
}

const line = async (at: string, ...args: string[]) => (await ask(at, ...args))?.split("\n")[0].trim() || null;
export const topOf = (folder: string) => line(folder, "rev-parse", "--show-toplevel");
const isOpenName = (name: string) => /[$%`*]/.test(name);

/** Whether everybody may see this repository: GitHub is asked as somebody without a sign-in. Null: nobody knows. */
export type IsPublic = (place: string) => Promise<boolean | null>;
export const isPublic: IsPublic = async (place) => {
	const [, name] = /^github\.com\/([\w.-]+\/[\w.-]+)$/.exec(place) ?? [];
	if (!name) return null;
	try {
		await (await request(`https://api.github.com/repos/${name}`, { signal: AbortSignal.timeout(8_000) })).all();
		return true;
	} catch (error) {
		return (error as { status?: number }).status === 404 ? false : null;
	}
};

/** The text that goes along with a commit or a release. */
const textsOf = ({ args, command }: Step) => [...command.texts, ...args.flatMap((arg, at) => {
	const [, own] = /^(?:--(?:message|notes|title|body)=|-m(?=.))(.*)$/s.exec(arg) ?? [];
	return own ?? (/^(?:-[a-z]*m|-[nt]|--(?:message|notes|title|body))$/.test(args[at - 1] ?? "") ? arg : []);
})];

/** What a `git commit` takes along that isn't committed yet, after these `git add`. */
function openOf(adds: Step[], commit: Step, args: string[]): Open {
	const named = [...adds, commit].flatMap((step) => {
		const isAdd = step !== commit;
		const [, words] = ofGit(step.args);
		if (isAdd && (hasLetter(words, "A") || hasLetter(words, "u") || has(words, "--all --update"))) return [null];
		const pieces = step.pieces.slice(step.pieces.length - words.length);
		const end = words.includes("--") ? words.indexOf("--") : pieces.length;
		const isThere = (piece: Step["pieces"][number]) => (filesOf(piece, step) ?? []).some((file) => existsSync(file));
		// Among the words of a commit is its message, too.
		const paths = pieces.filter((piece, at) => at > end || (!piece.text.startsWith("-") && (isAdd || isThere(piece))));
		return paths.map((piece) => (piece.stars || /^(?:\.$|:)/.test(piece.text) ? null : filesOf(piece, step)));
	});
	const isAll = hasLetter(args, "a") || args.includes("--all");
	if (named.includes(null) || (named.length && isAll)) return "all";
	if (named.length) return named.flatMap((files) => files ?? []);
	return isAll ? "tracked" : "staged";
}

/** `sure`: the line could be read whole. Null: nothing of it becomes public. */
export async function leavingOf(steps: Step[], sure: boolean, text: string, session: SessionInfo, isSeen: IsPublic): Promise<Leaving | null> {
	const leaving: Leaving = { commits: [], open: [], fresh: [], packages: [], files: [], texts: [] };
	const pushes: { at: string; step: Step; args: string[]; unsure: boolean }[] = [];
	const [adds, commits, brings, whole]: [Step[], [Step, string[]][], string[], string[]] = [[], [], [], []];
	let opens = false; // The line itself makes a repository that everybody sees.
	const releases: Step[] = [];
	for (const step of steps) {
		const { name, args } = step;
		const at = step.at[0] ?? session.folder;
		if (name === "git") {
			const [sub, rest] = ofGit(args);
			const sent = sub === "push" ? rest : /^(?:subtree|lfs)$/.test(sub) ? sentBy(rest) : null;
			const { dry, deletes } = read(sent ?? []);
			if (sent && !dry && !deletes) pushes.push({ at: foldersOfGit(step)[0] ?? at, step, args: sent, unsure: false });
			if (/^(?:add|stage)$/.test(sub)) adds.push(step);
			if (sub === "commit") commits.push([step, rest]);
			// `main..fix`: the last one is what comes.
			if (/^(?:merge|rebase|cherry-pick|checkout|switch)$/.test(sub)) brings.push(...rest.filter((arg) => !arg.startsWith("-")).map((arg) => arg.split(/\.{2,3}/).at(-1) as string));
			continue;
		}
		const [one = "", two = ""] = names(args);
		if (name === "gh") {
			if (one === "release" && (two === "upload" || (/^(?:create|edit)$/.test(two) && isFinal(name, args)))) releases.push(step);
			if (one !== "repo" || !isFinal(name, args) || !/^(?:create|new|edit)$/.test(two)) continue;
			opens = true;
			const source = args.find((arg) => arg.startsWith("--source="))?.slice(9) ?? args[args.findIndex((arg) => /^(?:-s|--source)$/.test(arg)) + 1 || args.length];
			const other = names(args).slice(2).find((word) => /^(?:https:\/\/github\.com\/)?[\w.-]+\/[\w.-]+$/.test(word)); // Not "public", a value.
			const isThis = async (name: string) => (await ask(at, "remote", "get-url", "--all", "origin"))?.split("\n").some((address) =>
				repository(address, at)?.toLowerCase() === `github.com/${name.replace("https://github.com/", "").toLowerCase()}`);
			if (two === "edit" && (!other || (await isThis(other)))) whole.push(at); // Another one's commits aren't here.
			if (two !== "edit" && source) whole.push(filesOf(source, step)?.[0] ?? at);
		} else if (published(name, args)?.startsWith("the registry")) {
			const folder = one === "publish" && two ? filesOf(two, step)?.[0] : null; // `npm publish packages/hats`
			const from = folder && statSync(folder, { throwIfNoEntry: false })?.isDirectory() ? folder : at;
			leaving.packages.push({ top: await topOf(from), folder: from, program: name });
		}
	}
	// `x=push; git $x`: what can't be read may send anything.
	if (!pushes.length && !sure && /\bgit\b[^\n]*\bpush\b/.test(text)) pushes.push({ at: session.folder, step: { args: [], before: [], drift: "settings" } as unknown as Step, args: [], unsure: true });

	const seenAt = async (addresses: string[] | null) => {
		if (opens || !addresses?.length) return true; // One without an address may get it in the same line.
		const places = addresses.flatMap((address) => repository(address, session.folder) ?? []);
		return (await Promise.all(places.map(isSeen))).some((is) => is !== false);
	};
	const committed = async (top: string) => {
		for (const [step, args] of commits) {
			if ((await topOf(foldersOfGit(step)[0] ?? step.at[0] ?? session.folder)) !== top) continue;
			leaving.open.push({ top, open: openOf(adds, step, args) });
			leaving.texts.push(...textsOf(step));
		}
	};
	for (const { at, step, args, unsure } of pushes) {
		const top = await topOf(at);
		const { addresses, remote } = await pushOf(at, args, step);
		if (!(await seenAt(addresses))) continue;
		if (!top) {
			if (commits.length || unsure) leaving.fresh.push(at);
			continue;
		}
		if (unsure) leaving.open.push({ top, open: "all" });
		else await committed(top);
		leaving.commits.push({ top, words: await wordsOf(at, args, remote, brings, unsure) });
	}
	for (const at of whole) {
		const top = await topOf(at);
		if (top) await committed(top);
		if (top) leaving.commits.push({ top, words: ALL });
		else leaving.fresh.push(at);
	}
	for (const step of releases) {
		const at = step.at[0] ?? session.folder;
		if (!(await seenAt((await ask(at, "remote", "get-url", "--all", "origin"))?.split("\n").filter(Boolean) ?? null))) continue;
		leaving.texts.push(...textsOf(step));
		// With a name for the page: `hats.zip#For Windows`.
		for (const word of names(step.args).slice(2)) for (const file of filesOf(word.split("#")[0], step) ?? []) {
			if (statSync(file, { throwIfNoEntry: false })?.isFile()) leaving.files.push({ folder: join(file, ".."), name: file.slice(join(file, "..").length + 1) });
		}
	}
	return Object.values(leaving).some((all: unknown[]) => all.length) ? leaving : null;
}

/** The commits that a push takes along, but those that the remote is known to have. */
async function wordsOf(at: string, args: string[], remote: string | null, brings: string[], unsure: boolean): Promise<string[]> {
	const { specs, wide } = read(args);
	const isThere = async (name: string) => (await line(at, "rev-parse", "--verify", "--quiet", name)) !== null;
	const from = specs.map((spec) => spec.replace(OPEN_BRANCH, "HEAD").replace(/^\+/, "").split(":")[0]);
	const bySettings = async () => (await line(at, "config", "--get", `remote.${remote}.push`)) !== null || (await line(at, "config", "--get", "push.default")) === "matching";
	const isWide = unsure || wide || remote === null || from.some(isOpenName) || (!specs.length && (await bySettings()));
	const words = isWide ? ["HEAD", ...ALL.slice(0, 2)] : specs.length ? from.filter(Boolean) : ["HEAD"];
	// A branch that the same line makes is this one until then.
	const known = await Promise.all([...words, ...brings].map(async (word, n) => (ALL.includes(word) || (await isThere(word)) ? word : n < words.length && (await isThere("HEAD")) ? "HEAD" : null)));
	const all = [...new Set(known.filter((word) => word !== null))];
	const has = remote !== null && (await line(at, "config", "--get", `remote.${remote}.url`)) !== null;
	return all.length && has ? [...all, "--not", `--remotes=${remote}`] : all;
}
