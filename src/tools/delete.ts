/** The tool that deletes a file or a folder, by the recycle bin. */

import { readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, parse } from "node:path";
import type { Tool, ToolContext } from "../api";
import { reason, schema, stopIfAsked } from "./args";
import { LARGE, type Changes } from "./changes";
import { NOT_IN_PLAN } from "./edit";
import { entryAt, isFar, isInside, itselfAt, onWindows, realPath, shown, slashes } from "./files";
import { notCopied } from "./gone";
import { keepFolder, keepGone, notKept, settle } from "./kept";
import { asksToEdit, isSkill, isTemporary } from "./places";
import { pathIn } from "./read";
import { decode } from "./text";
import { toldOf } from "./told";
import { stuck, type Trash } from "./trash";

/** Folders of the system, and the user's own main ones: what is in the second may go. */
export const SYSTEM = onWindows
	? [process.env.SystemRoot, process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.ProgramData]
		.filter((path) => path !== undefined)
	: ["/bin", "/boot", "/dev", "/etc", "/lib", "/opt", "/proc", "/sbin", "/sys", "/usr", "/var", "/System", "/Library",
		"/Applications"];
export const MAIN = ["Desktop", "Documents", "Downloads", "Music", "Pictures", "Videos", "Movies", "OneDrive", "AppData", "AppData/Local",
	"AppData/Roaming", "Library", ".config", ".ssh", ".local"];

/** Why this is never deleted; null when it may be. */
export function neverDeleted(path: string, { session, host }: Pick<ToolContext, "session" | "host">): string | null {
	const holds = (folder: string) => isInside(path, realPath(folder));
	if (parse(path).root === path) return "it is a whole drive";
	if (holds(session.folder)) return "the session's own folder is in it";
	if (holds(homedir())) return "the user's own folder is in it";
	if (isInside(realPath(session.folder), path)) return null;
	if (MAIN.some((name) => holds(join(homedir(), name)))) return "it is one of the user's main folders";
	const temporary = isInside(realPath(tmpdir()), path);
	if (!temporary && SYSTEM.some((folder) => holds(folder) || isInside(folder, path))) return "it belongs to the system";
	return holds(host.data) ? "Arbor's own data is in it" : null;
}

export function deleteTool(changes: Changes, trash: Trash): Tool {
	/** What the user was told of each path that the bin can't take, by session and path. */
	const told = new Set<string>();

	const pathFor = (args: Parameters<Tool["check"]>[0], context: ToolContext) => {
		const path = pathIn(args, context);
		if (/[*?]/.test(path)) throw new Error("Nothing was deleted: give one file or folder by its name, without * and ?.");
		// A link is deleted, not what it leads to.
		const itself = isFar(path) ? path : itselfAt(path);
		const why = neverDeleted(itself, context);
		if (why) throw new Error(`Nothing was deleted. Arbor never deletes ${slashes(path)}: ${why}.`);
		if (isFar(itself)) return itself;
		if (!entryAt(itself)) throw new Error(`Nothing is at ${slashes(path)}: there is nothing to delete.`);
		return itself;
	};
	/** `refusal`: it could only go for good. `trouble`: nobody knows, as the look at the bin failed. */
	const lookAtBin = async (path: string): Promise<{ refusal: string | null; trouble: string | null }> => {
		if (isFar(path)) return { refusal: "it is on another computer", trouble: null };
		return trash.refuses(path).then((refusal) => ({ refusal, trouble: null }), (error) => ({ refusal: null, trouble: reason(error) }));
	};

	const isPassing = (path: string, context: ToolContext) => !isFar(path) && isTemporary(context, path);
	const isSkillFolder = (path: string, context: ToolContext) => !isFar(path) && entryAt(path)?.isDirectory() === true && isSkill(context, path);

	return {
		name: "delete_file",
		about: "Deletes a file, or a folder with all that is in it, by moving it to the recycle bin, where the user can get it back. Use this for every delete, not a command. Delete only what the task calls for or what you made yourself.",
		schema: schema({ file_path: ["string", "The file or folder: from the session's folder on, or a whole path."] }),
		kind: "edit",
		also: ["delete_files", "delete", "remove_file"],
		async check(args, context) {
			const path = pathFor(args, context);
			const name = shown(context.session.folder, path);
			const { refusal, trouble } = await lookAtBin(path);
			const needs = [asksToEdit(context, path)];
			const loose = isSkillFolder(path, context) ? notKept(path, [path]) : null;
			if (context.session.asking === "bypass") {
				// Past the bin a copy does it.
				const why = refusal ?? trouble;
				const never = why === null || isPassing(path, context) ? null : notCopied(path, context);
				if (never !== null) told.add(`${context.session.id} ${path}`);
				return { title: `Delete ${name}`, inPlan: NOT_IN_PLAN, changes: [path], needs: never === null ? needs
					: [...needs, { why: `Deletes ${name} for good: ${why}, and ${never}`, always: true }] };
			}
			if (loose) needs.push({ why: `Deletes skills of which no copy can be kept: ${loose}`, always: true });
			if (refusal) {
				told.add(`${context.session.id} ${path}`);
				needs.push({ why: `Deletes ${name} for good: ${refusal}`, always: true });
			}
			if (trouble) needs.push({ why: `Moves ${name} to the recycle bin, which couldn't be looked at, so maybe it doesn't keep it: ${trouble}`, always: true });
			return { title: `Delete ${name}`, inPlan: NOT_IN_PLAN, changes: [path], needs };
		},
		async run(args, context) {
			const path = pathFor(args, context);
			const name = shown(context.session.folder, path);
			const { id } = context.session;
			const agreed = told.delete(`${id} ${path}`);
			const { refusal: why, trouble } = await lookAtBin(path);
			const isUnasked = (why ?? trouble) !== null && !agreed && context.session.asking === "bypass";
			const isFree = isUnasked && isPassing(path, context);
			const isCopied = isUnasked && !isFree && notCopied(path, context) === null;
			if (why && !agreed && !isCopied && !isFree) throw new Error(`Nothing was deleted: the recycle bin can't take ${name} now, as ${why}. Try again, so that the user is asked.`);
			stopIfAsked(context);
			// Its content is kept for the list of what this session changed, unless it is too much, as it may be in a folder.
			const found = entryAt(path);
			const text = found?.isFile() && found.size <= LARGE ? decode(readFileSync(path))?.text ?? "" : "";
			const gone = (kept: boolean) => context.did({ changed: toldOf(path, context.session, context.host.data, text, null, kept) });
			if (found?.isFile() && found.size <= LARGE) changes.keep(id, path);
			else changes.unseen.add(id);
			const kept = isCopied ? await keepGone(changes, id, [path]) : isSkillFolder(path, context) && !notKept(path, [path]) ? await keepFolder(changes, id, path) : null;
			let copies = "";
			try {
				if (why) rmSync(path, { recursive: true });
				else await trash.take(path).catch((error) => {
					throw new Error(stuck(name, error));
				});
			} finally {
				if (kept) copies = await settle(changes, kept, context);
			}
			const isKept = changes.wrote(id, path);
			if (!kept) gone(isKept || !why);
			if (why && !agreed) return { ok: true, text: `Deleted ${name}, which the recycle bin can't take, as ${why}. ${copies}`.trimEnd() };
			if (why) return { ok: true, text: `Deleted ${name} for good, as the user agreed.` };
			return { ok: true, text: `Moved ${name} to the recycle bin.` };
		},
	};
}
