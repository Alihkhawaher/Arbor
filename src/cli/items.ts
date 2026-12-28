/** How the items of a chat look as lines: a step is one, with what went wrong or was changed below it. */

import type { Item, SessionInfo, ToolItem } from "../api";
import { type Span, type Style, honest, oneLine, paint, paintAll, wrap, clean } from "./text";

/** Signs that the old Windows console's fonts have, too. */
export const MARKS = { done: "·", works: "○", waits: "♦", failed: "×", stopped: "-" };

export function seconds(ms: number): string {
	const all = Math.round(ms / 1000);
	return all < 60 ? `${all} s` : all < 3600 ? `${Math.floor(all / 60)} min ${all % 60} s` : `${Math.floor(all / 3600)} h ${Math.floor((all % 3600) / 60)} min`;
}
export const count = (tokens: number) => (tokens < 1000 ? `${tokens}` : tokens < 100_000 ? `${(tokens / 1000).toFixed(1)}k` : `${Math.round(tokens / 1000)}k`);

/** How many lines a unified diff adds and takes away. */
export function plusMinus(diff: string): string {
	const lines = diff.split("\n");
	return `+${lines.filter((line) => /^\+(?!\+\+ )/.test(line)).length} −${lines.filter((line) => /^-(?!-- )/.test(line)).length}`;
}

export function toolSpans(item: ToolItem, now = 0): Span[] {
	const mark: Span = {
		writing: ["good", MARKS.works], running: ["good", MARKS.works], waits: ["wait", MARKS.waits], done: ["quiet", MARKS.done],
		failed: ["bad", MARKS.failed], refused: ["bad", MARKS.failed], stopped: ["quiet", MARKS.stopped],
	}[item.state] as Span;
	const after = [
		item.state === "writing" && item.written ? `${count(item.written)} characters` : "",
		item.detailKind === "diff" && item.state === "done" ? plusMinus(item.detail) : "",
		item.state === "refused" || item.state === "stopped" ? item.state : "",
		item.took !== null && item.took >= 1000 ? seconds(item.took) : now && item.state === "running" ? seconds(now - item.at) : "",
	].filter(Boolean).join(", ");
	return [mark, ["", ` ${honest(item.title).replace(/\s+/g, " ").trim() || item.tool}`], ["quiet", after && `  ${after}`]];
}

/** Each line by itself. `hang`: how much further in the rest of a line begins that takes more than a row. */
export const block = (text: string, width: number, style: Style = "", hang = 0) =>
	text.split("\n").flatMap((line) => wrap([[style, line]], Math.max(10, width - 5), hang)).map((row) => `  ${paintAll(row)}`);

/** The lines of an item that is over; the model's text goes its own way (`Prose`). */
export function linesOf(item: Item, width: number, sessions: ReadonlyMap<string, SessionInfo>): string[] {
	const line = (spans: Span[], hang = 2) => wrap(spans, width - 1, hang).map(paintAll);
	switch (item.type) {
		case "message": {
			const { from } = item;
			const who = from.by === "session" ? `From session "${oneLine(sessions.get(from.session)?.title ?? from.session)}"`
				: from.by === "itself" ? "From its own timer or command" : from.by === "schedule" ? `From the schedule "${oneLine(from.name)}"` : from.by === "elsewhere" ? `From ${oneLine(from.name)}` : "";
			const text = clean(item.text).trim().split("\n").flatMap((part) => wrap([[who ? "quiet" : "strong", part]], width - 3));
			const files = item.files.map((path) => paint("quiet", `  @${oneLine(path)}`));
			return [...(who ? [paint("quiet", who)] : []), ...text.map((row, at) => `${at || who ? "  " : `${paint("good", "›")} `}${paintAll(row)}`), ...files];
		}
		case "thinking":
			return [paint("quiet", `${MARKS.done} Thought${item.took === null ? "" : ` for ${seconds(item.took)}`}`)];
		case "compacted":
			return line([["quiet", `${MARKS.done} Made shorter: ${count(item.before)} tokens are ${count(item.after)} now`]]);
		case "note":
			return line([[item.level === "error" ? "bad" : "quiet", `${item.level === "error" ? MARKS.failed : MARKS.done} ${oneLine(item.text)}`]]);
		case "tool": {
			const lines = line(toolSpans(item));
			if (item.state === "failed") lines.push(...block(clean(item.output).trim(), width, "quiet").slice(0, 4));
			// A page that was shown is its address here, which most terminals open.
			const shown = item.show?.url ? [item.show.url] : item.kind === "media" || item.show ? item.files : [];
			for (const line of [item.show?.caption, ...shown]) if (line) lines.push(paint("quiet", `  ${oneLine(line)}`));
			return lines;
		}
		case "text":
			return [];
	}
}

/** What the user says yes to, or looks at again: the command or the change, `most` rows of it. */
export function detailLines(item: ToolItem, width: number, most: number): string[] {
	const text = honest(item.detail).replace(/\n+$/, "");
	if (!text) return [];
	const rows = item.detailKind === "diff"
		? text.split("\n").flatMap((line) => block(line, width, /^(\+\+\+|---|diff |index )/.test(line) ? "quiet" : { "+": "good", "-": "bad", "@": "quiet" }[line[0]] as Style ?? ""))
		: block(text, width, item.detailKind === "command" ? "code" : "");
	if (rows.length <= most) return rows;
	return [...rows.slice(0, most), paint("wait", `  … ${rows.length - most} more lines: "v" shows all`)];
}
