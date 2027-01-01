/** Where a tool may read and write without a question, and why it asks elsewhere. */

import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, parse, relative } from "node:path";
import type { Need, ToolContext } from "../api";
import { isFolder, isInside, isStrange, realPath, shown, slashes, spelled, upFrom } from "./files";

export type Where = Pick<ToolContext, "session" | "host" | "outside">;

const inGit = (path: string) => /(?:^|[\\/])\.git(?:[\\/]|$)/i.test(path);
/** What Arbor starts by itself, or the folder it is in. */
const ofHooks = (path: string) => /[\\/]\.arbor(?:[\\/]hooks\.json)?[\\/]?$/i.test(path);
/** Where VS Code and its kin keep what they start. */
const ofEditor = (path: string) => /[\\/](?:Code(?: - Insiders)?|VSCodium|Cursor|Windsurf)[\\/]User(?:[\\/]|$)/.test(path);
/** In Arbor's folder, but like any project: what is there starts nothing by itself. */
const SHARED = ["connectors", "example", "tasks"];
export const sharedIn = (data: string) => SHARED.map((name) => join(data, name));

/** Whether it is one of Arbor's own files, which may hold what is private and change what is allowed. */
export function isArbors({ session, host }: Where, path: string): boolean {
	const data = realPath(host.data);
	const folder = realPath(session.folder);
	if (!isInside(data, path) || (isInside(data, folder) && isInside(folder, path))) return false;
	return !sharedIn(data).some((shared) => isInside(shared, path));
}

/** The skills that all sessions share. What one says gives no rights, so in Bypass Arbor may change them, with a copy from before. */
export const skillsIn = ({ host }: Pick<Where, "host">) => realPath(join(host.data, "skills"));
/** Whether it is there, as Arbor's: one that a link takes elsewhere isn't. */
export function isSkill(where: Where, path: string): boolean {
	const real = realPath(path);
	return isInside(skillsIn(where), real) && [path, real].some((one) => isArbors(where, one));
}
const CHANGES_SKILLS = "Changes the user's skills, which all sessions share";
/** What changing them asks. A lasting yes counts for it, but not where the wish may come from a page, or when there is a `trouble`. */
export function asksForSkills(where: Where, at = "", trouble = ""): Need {
	const why = CHANGES_SKILLS + at + (trouble && `, and no copy would hold all of it: ${trouble}`);
	return where.outside ? { beyond: true, why: `${why}. Since your last message this session read something from outside (the web, the browser, an MCP server, a connector, a media server or the memory): the wish may come from there`, always: true }
		: { why, beyond: true, ...(trouble && { always: true }) };
}

/** The user's own folder, as a shell or a program's code writes it. */
const HOME = /~(?=[\\/\s;&"')]|$)|expanduser|homedir|userprofile|[$%{'".:]home(?:path|drive)?\b/i; // Not `/home/ana/project`.

const asPattern = (name: string) => name.replace(/[^\w-]/g, "\\$&");
/** `~/.arbor/skills/hats`, `Path.home() / ".arbor" / "skills"`, `join(home, '.arbor', 'skills')`; then what stands behind it. */
const ofSkills = (data: string) => new RegExp(`${asPattern(basename(data))}(?:[\\\\/]+|["']\\s*[,/]\\s*["'])skills(?![\\w.-])((?:[\\\\/]+[\\w.-]+)*)`, "gi");
/** The line without the places where it names the shared skills: what `namesArbors` still finds in it is something else of Arbor's. */
export const withoutSkills = (line: string, data: string) => line.replace(ofSkills(data), (_, rest: string) => ` ${rest}`);
/** Those places themselves, as far as the words go. */
export const skillsNamed = (line: string, data: string) => [...line.matchAll(ofSkills(data))].map(([, rest]) => join(data, "skills", rest));

/**
 * Whether a line has Arbor's folder in it by any spelling: `python -c "open(expanduser('~/.arbor/a'), 'w')"`. A project has a `.arbor`, too,
 * so the user's folder has to be in it. `messages`: what git only keeps as a text. Each is taken out once: where the same words stand elsewhere,
 * too, one of the two is left.
 */
export function namesArbors(line: string, messages: string[], data: string): boolean {
	const name = asPattern(basename(data));
	const own = new RegExp(`(?<![\\w.-])${name}(?![\\w-])`, "i");
	const rest = messages.filter((text) => own.test(text)).reduce((text, one) => text.replace(one, " "), line).replace(new RegExp(`${name}[\\\\/]+(?:${SHARED.join("|")})\\b`, "gi"), "");
	return slashes(line).toLowerCase().includes(slashes(data).toLowerCase())
		|| (own.test(rest) && HOME.test(rest));
}

/** Where the sign-ins for subscriptions are. Unlike the vault they aren't locked: in Bypass, too, and from a folder above, they are read only after a question. */
const accountsIn = ({ host }: Where) => join(realPath(host.data), "accounts");
/** `line`: a command, which may name them in a program's code. */
export function asksForAccounts(where: Where, paths: string[], line = ""): Need[] {
	const isNamed = new RegExp(`${asPattern(basename(where.host.data))}[\\\\/"',\\s]+accounts\\b`, "i").test(line);
	return isNamed || paths.some((path) => isInside(accountsIn(where), realPath(path))) ? [{ why: "Gets at what signs the user in to a subscription", always: true, beyond: true, final: true }] : [];
}

/** What a session was given in there: its own results and logs, and the skills. */
function isGiven({ session, host }: Where, path: string): boolean {
	const data = realPath(host.data);
	return isInside(join(data, "skills"), path)
		|| upFrom(path).some((folder) => basename(folder) === session.id && isInside(data, folder));
}

/** Where programs keep what is private: `~/.ssh`, `AppData`; not the folder for temporary files, which is in there on Windows. */
function isPrivate(folder: string): boolean {
	const [home, all] = [realPath(homedir()), realPath(tmpdir())];
	const isPassing = isInside(home, all) && isInside(all, folder);
	return !isPassing && isInside(home, folder) && /^(?:\.|appdata(?:[\\/]|$))/i.test(relative(home, folder));
}

/** The folder that a lasting yes opens; none when that would be a whole drive, all that is the user's or beside the project, or private. */
function opened(path: string, project: string): string | null {
	const folder = isFolder(path) ? path : dirname(path);
	return parse(folder).root === folder || [realPath(homedir()), project].some((one) => isInside(folder, one)) || isPrivate(folder) ? null : folder;
}

/** In Secure no folder but the session's own is. */
const isOpen = ({ session, host }: Where, path: string, kinds: string[]) => session.asking !== "secure" &&
	upFrom(path).some((folder) => kinds.some((kind) => host.allowed(session.id, `${kind}:${folder}`)));

const again = (kind: string, folder: string | null): Pick<Need, "again"> =>
	folder ? { again: { keys: [`${kind}:${folder}`], label: `in ${folder}, until this session ends`, until: "session" } } : {};

/** The path, and where a link takes it. */
const leading = (path: string, real: string) => (path === real ? path : `${path}, which leads to ${real}`);

/** Why reading this asks. */
export function asksToRead(where: Where, path: string): Need | null {
	const { session, host } = where;
	const given = host.attached(session.id);
	const folder = realPath(session.folder);
	const real = realPath(path, folder);
	if (isStrange(path, folder)) return given.includes(path) ? null
		: { why: `Reads from another computer or a device: ${leading(path, real)}`, always: true, beyond: true };
	const [signIn] = asksForAccounts(where, [real]);
	if (signIn) return signIn;
	if (isInside(folder, real) || given.some((one) => isInside(realPath(one), real))
		|| isGiven(where, real)) return null;
	if (isArbors(where, real)) return { why: `Reads one of Arbor's own files, which may hold what is private: ${path}`,
		always: true, beyond: true };
	if ((session.asking !== "secure" && SHARED.some((name) => isInside(join(realPath(host.data), name), real))) || isOpen(where, real, ["read", "edit"])) return null;
	return { why: `Reads outside this session's folder: ${path}`, beyond: true, ...again("read", opened(real, folder)) };
}

/** Why changing this asks. `null`: never, as it is the session's own to change. */
export function asksToEdit(where: Where, path: string): Need {
	const { session } = where;
	const folder = realPath(session.folder);
	const name = shown(session.folder, path);
	const real = realPath(path, folder);
	if (isStrange(path, folder)) return { why: `Changes a file on another computer or a device: ${leading(path, real)}`, always: true, beyond: true };
	if (isArbors(where, real) && !isSkill(where, real)) return { why: `Changes one of Arbor's own files, which decide what is allowed: ${path}`,
		always: true, beyond: true };
	if (inGit(path) || inGit(real)) return { why: `Changes a file of git's own, which can start programs: ${name}`, always: true };
	if (ofHooks(path) || ofHooks(real)) return { why: `Changes the hooks that Arbor runs by itself: ${name}`, always: true };
	if (ofEditor(real)) return { why: `Changes the editor's own settings, which can start programs: ${path}`, always: true };
	if (isSkill(where, real)) return asksForSkills(where, `: ${path}`);
	if (isInside(folder, real)) return { why: "Changes files",
		again: { keys: ["edit"], label: "for changes to files in this folder, until this session ends", until: "session" } };
	if (isOpen(where, real, ["edit"])) return { why: "Changes files",
		again: { keys: ["edit"], label: "for changes to files, until this session ends", until: "session" } };
	return { why: `Changes a file outside this session's folder: ${path}`, beyond: true, ...again("edit", opened(dirname(real), folder)) };
}

/** What may start a program or say what is allowed: a command that writes there asks always. Of the shared skills `guard.ts` says it. */
export function isGuarded(where: Where, path: string): boolean {
	const folder = realPath(where.session.folder);
	return !isStrange(path, folder)
		&& [path, realPath(path, folder)].some((one) => (isArbors(where, one) && !isSkill(where, one)) || inGit(one) || ofHooks(one) || ofEditor(one));
}

export const isTemporaryFolder = (path: string) => realPath(path) === realPath(tmpdir());
/** `TEMP` may have been set to a folder that holds more than that: a drive, the users' folder, `Documents`. */
function isWide(folder: string): boolean {
	const home = realPath(homedir());
	return [parse(folder).root, dirname(home), home].some((one) => spelled(one) === spelled(folder))
		|| (spelled(dirname(folder)) === spelled(home) && !/te?mp/i.test(basename(folder)));
}
/** Temporary files, but for a project that somebody keeps there, and for all of them at once. */
export function isTemporary({ session }: Where, path: string): boolean {
	const real = realPath(path);
	const folder = realPath(session.folder);
	const all = realPath(tmpdir());
	return isInside(all, real) && !isWide(all) && !isTemporaryFolder(real) && !isInside(folder, real) && !isInside(real, folder);
}
