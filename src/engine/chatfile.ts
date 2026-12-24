/** A chat as a file, to keep outside of Arbor: the same in each of its forms. */

import { type ChatForm, type Item, OUTPUT_KEPT, type ToolItem, type ToolState } from "../api";
import { type Form, FORMS, oneLine } from "./chatforms";
import type { Core } from "./engine";
import { eachItem, isUsers } from "./log";
import { dayOf, minuteOf } from "./prompt";

const LONGEST_RESULT = 2_000;
const LONGEST_NAME = 80;

const STATES: Record<ToolState, string> = {
	done: "", failed: " (failed)", refused: " (refused)", stopped: " (stopped)", waits: " (waits for you)", running: " (still runs)", writing: " (still runs)",
};

interface Part { who: string; at: number; text: string }

function step(form: Form, { title, state, detail, detailKind, output, files, cut }: ToolItem): string {
	const rows: string[] = [];
	if (detail) rows.push(form.code(detail, detailKind === "diff" ? "diff" : ""));
	if (cut && detail.length >= OUTPUT_KEPT) rows.push(form.note("Cut here: it is longer than that."));
	if (output) rows.push(form.code(output.slice(0, LONGEST_RESULT).replace(/[\uD800-\uDBFF]$/, ""), ""));
	if (output.length > LONGEST_RESULT) rows.push(form.note(`Cut here: only the first ${LONGEST_RESULT.toLocaleString("en")} characters of the result.`));
	return form.step(title, STATES[state], [...rows, ...(files.length ? [form.files(files)] : [])]);
}

/** Without a `who` it isn't anybody's word: it stands below what came before. */
function partOf(form: Form, item: Item, titleOf: (session: string) => string): Part | null {
	const { at } = item;
	switch (item.type) {
		case "message": {
			const { from, files } = item;
			const who = from.by === "user" ? "User" : from.by === "session" ? `From the session "${titleOf(from.session)}"`
				: from.by === "itself" ? "From this session's timer or command" : from.by === "schedule" ? `From the schedule "${from.name}"` : `From ${from.name}`;
			const words = item.text.trim() ? [form.words(item.text, true, isUsers(from))] : [];
			return { who, at, text: [...words, ...(files.length ? [form.files(files)] : [])].join("\n\n") };
		}
		case "text":
			return item.text.trim() ? { who: "Arbor", at, text: form.words(item.text, false, false) } : null;
		case "tool":
			return { who: "Arbor", at, text: step(form, item) };
		case "note":
			return { who: "", at, text: form.note(item.text) };
		case "compacted":
			return { who: "", at, text: form.note(item.way ? "From here on the model can only look the older part up." : "From here on the model has a summary in place of the older part.") };
		case "thinking":
			return null;
	}
}

/** One that every system takes: no sign with a meaning there, no name of a device, not hidden, and not too long. */
function fileName(title: string): string {
	const name = oneLine(title.replace(/[<>:"/\\|?*]/g, " ").replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " "));
	const short = name.slice(0, LONGEST_NAME).replace(/[\uD800-\uDBFF]$/, "").replace(/^[. ]+|[. ]+$/g, "") || "Chat";
	return `${/^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)( *\.|$)/i.test(short) ? "Chat " : ""}${short}`;
}

/** Reads the chat once, from its end, and keeps of each entry only what goes into the file. */
export function chatFile(core: Core, id: string, as: ChatForm): { name: string; text: string } {
	const { store } = core;
	const form = FORMS[as];
	const talk = core.talk(id);
	talk.flush();
	const { title, folder, model, created, updated } = store.session(id);
	const titleOf = (session: string) => (store.has(session) ? store.session(session).title : session);
	const parts = new Map<number, Part | null>();
	const take = (item: Item) => void (parts.has(item.id) || parts.set(item.id, partOf(form, item, titleOf)));
	// What happens right now is newer than the disk.
	for (const item of talk.live.items) take(item);
	eachItem(store.log(id), { runs: !talk.turn && store.elsewhere.has(id) }, take, ({ next, to, files }) => {
		const what = to === null ? "the files were put" : `the chat${files ? " and the files were" : " was"} taken`;
		parts.set(next - 0.5, { who: "", at: 0, text: form.note(`Here ${what} back to an earlier message.`) });
	});
	const days = [...new Set([dayOf(created), dayOf(updated)])].join(" to ");
	const name = oneLine(title) || "Chat";
	const rows = [form.top(name, [["Folder", folder, true], ...(model ? [["Model", `${model.provider}/${model.model}`, true] as [string, string, boolean]] : []), ["Days", days]])];
	let last = "";
	for (const number of [...parts.keys()].sort((a, b) => a - b)) {
		const part = parts.get(number);
		if (!part) continue;
		const { who, at, text } = part;
		const heading = `${who}, ${dayOf(at)}`;
		if (who && (heading !== last || who !== "Arbor")) rows.push(form.head(`${who}, ${minuteOf(at)}`));
		if (who) last = heading;
		rows.push(text);
	}
	return { name: `${fileName(title)}.${form.ending}`, text: form.whole(rows, name) };
}
