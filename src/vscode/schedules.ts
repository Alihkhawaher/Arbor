/** Reads the old Arbor's schedules, which began new sessions by themselves. */

import { copyFile, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { Broken, ifThere } from "./moving";
import { text } from "./old";
import { parts } from "./rules";

type Row = Record<string, unknown>;

export interface OldSchedule {
	/** Its file, or what the old database calls it. */
	id: string;
	name: string; on: boolean; message: string;
	when: string | number; folder: string; plan: boolean; provider: string; model: string;
	/** Where it still is, when it has a file. */
	file: string;
	/** What it had and has no place here. */
	lost: string[];
	/** Why it can't come over; empty: it can. */
	stays: string;
}

/**
 * They stood in files, `cron/<name>.cron.md` or `.event.md`, and in a database. That knows those files too, and has the ones made
 * on the command line, which have no file.
 * `half`: a folder for a copy of it. `broken` hears why it never can be read; when it can't just now, all of them have to wait, as
 * a file doesn't say everything.
 */
export async function oldSchedules(old: string, half: string, broken: (why: string) => void): Promise<OldSchedule[]> {
	const found: OldSchedule[] = [];
	let rows: Row[] = [];
	try {
		rows = await rowsOf(join(old, "data", "db", "cron.db"), half);
	} catch (error) {
		if (!(error instanceof Broken)) throw error;
		broken(error.message);
	}
	const folder = join(old, "cron");
	const names = (await ifThere(readdir(folder, { recursive: true }), [])).map((name) => name.replaceAll("\\", "/")).sort();
	for (const name of names) {
		if (!/\.(cron|event)\.md$/.test(name) || name.split("/").includes("reports")) continue;
		const file = join(folder, name);
		const row = rows.find((one) => `/${text(one.source_path).replaceAll("\\", "/")}`.endsWith(`/${name}`));
		rows = rows.filter((one) => one !== row);
		const title = basename(name).replace(/\.(cron|event)\.md$/, "");
		const content = await readFile(file, "utf8").catch(() => null);
		const { head, words } = parts(content ?? "");
		const field = (key: string) => new RegExp(`^${key}:[ \\t]*(["']?)(.*?)\\1[ \\t]*\\r?$`, "m").exec(head)?.[2] ?? "";
		const event = field("event") || (head && name.endsWith(".event.md") ? "something" : "");
		const one = schedule({
			...row, title: field("title") || title, prompt: words, schedule_expr: field("schedule"), event_type: event,
			workspace_root: text(row?.workspace_root) || field("workspaceRoot"), timezone: text(row?.timezone) || field("timezone"),
			enabled: Number(!/^false$/i.test(field("enabled")) && (!row || isOn(row))),
		}, name, file);
		found.push(content === null ? { ...one, on: false, stays: "It can't be read." } : one);
	}
	return [...found, ...rows.filter(({ removed }) => !Number(removed)).map((row) => schedule(row, text(row.spec_id)))];
}

const isOn = (row: Row) => Number(row.enabled) === 1 && !Number(row.removed);

function schedule(row: Row, id: string, file = ""): OldSchedule {
	const single = row.trigger_kind === "one_off";
	const when = text(row.schedule_expr).trim() || (single && Date.parse(text(row.next_run_at))) || "";
	const folder = text(row.workspace_root);
	const message = text(row.prompt).trim();
	const event = !when && text(row.event_type);
	const over = single && !!row.last_run_at;
	const zone = text(row.timezone);
	return {
		id, file, message, when, folder, name: text(row.title) || id, on: isOn(row) && !over && !!(when || event || single),
		plan: row.mode === "plan", provider: text(row.provider_id), model: text(row.model_id),
		lost: [
			zone && zone !== Intl.DateTimeFormat().resolvedOptions().timeZone && `Its times were those of ${zone}, and here they are this computer's.`,
			row.system_prompt && "It had a system prompt of its own, and here all sessions have the same.",
		].filter((why) => typeof why === "string" && why !== "") as string[],
		stays: over ? "It was for a single time, and that is over."
			: event ? `It ran at an event (${event}), and here a schedule has times.`
			: !when ? (single ? "It was for a single time, and doesn't say which." : "It doesn't say when it runs.")
			: !message ? "It has no message."
			: !isAbsolute(folder) ? "It doesn't say in which folder it works."
			: "",
	};
}

/** Read from a copy: where a database stands, SQLite leaves files beside it, also when it only reads. */
async function rowsOf(file: string, half: string): Promise<Row[]> {
	const state = async () => (({ size, mtimeMs }) => `${size} ${mtimeMs}`)(await stat(file));
	const before = await ifThere(state(), null);
	if (before === null) return [];
	// Not where an earlier copy was: a virus scanner may still hold that.
	const copy = join(half, `cron-${Date.now()}.db`);
	await mkdir(half, { recursive: true });
	await copyFile(file, copy);
	// What was written last isn't in the file itself yet.
	await ifThere(copyFile(`${file}-wal`, `${copy}-wal`), null);
	if ((await state()) !== before) throw new Error("Another program is writing to them.");
	const { DatabaseSync } = await import("node:sqlite");
	let db: InstanceType<typeof DatabaseSync> | null = null;
	try {
		db = new DatabaseSync(copy);
		if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'cron_specs'").get()) return [];
		return db.prepare("SELECT * FROM cron_specs").all() as Row[];
	} catch {
		throw new Broken(`${file} is broken.`);
	} finally {
		db?.close();
		await rm(half, { recursive: true, force: true }).catch(() => {});
	}
}
