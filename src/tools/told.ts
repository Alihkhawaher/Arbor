/** What a change is called in the history: a file, or by its place a skill, rules, hooks or a connector. */

import { join, relative } from "node:path";
import type { Changed, SessionInfo } from "../api";
import { isInside, realPath, shown, slashes } from "./files";
import { compare, linesOf, sizeOf } from "./text";

/** `data`: Arbor's own folder. */
export function kindOf(path: string, { folder }: Pick<SessionInfo, "folder">, data: string): Pick<Changed, "kind" | "name" | "path"> {
	const [own, all, real] = [realPath(folder), realPath(data), realPath(path)];
	const name = shown(own, real);
	const inData = (of: string) => (isInside(join(all, of), real) ? slashes(relative(join(all, of), real)).split("/")[0] : "");
	const skill = inData("skills") || (/(?:^|\/)\.arbor\/skills\/([^/]+)\/./.exec(name)?.[1] ?? "");
	if (skill) return { kind: "skill", name: skill, path: name };
	const connector = inData("connectors");
	if (connector) return { kind: "connector", name: connector, path: name };
	const kind = /(?:^|\/)\.arbor\/hooks\.json$/i.test(name) ? "hooks" : /(?:^|\/)(?:AGENTS|CLAUDE)\.md$/.test(name) ? "rules" : "file";
	return { kind, name, path: name };
}

/** One file as a tool changed it; none when it is as it was. Null: it isn't there. */
export function toldOf(path: string, session: Pick<SessionInfo, "folder">, data: string, before: string | null, after: string | null, kept: boolean): Changed[] {
	return before === after ? [] : [told(path, session, data, before, after, kept)];
}

/** The same of one that is known to be another now. A file that is no text is an empty one here. */
export const told = (path: string, session: Pick<SessionInfo, "folder">, data: string, before: string | null, after: string | null, kept: boolean): Changed => ({
	...kindOf(path, session, data), state: before === null ? "new" : after === null ? "gone" : "changed", ...sizeOf(compare(linesOf(before ?? ""), linesOf(after ?? ""))), kept,
});
