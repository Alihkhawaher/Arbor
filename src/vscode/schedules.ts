/** The old Arbor's schedules, which began new sessions by themselves. Nothing here does that: the user hears which there were. */

import { copyFile, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Rest } from "./move";
import { Broken, ifThere } from "./moving";
import { text } from "./old";
import { parts } from "./rules";

type Row = Record<string, unknown>;
interface Named { id: string; rest: Rest }

const NONE = "This Arbor has no schedules that start sessions yet.";
/** So much of the first message is shown. */
const BEGINNING = 100;

/**
 * They stood in files, `cron/<name>.cron.md` or `.event.md`, and in a database. That knows those files too, and has the ones made
 * on the command line, which have no file.
 * `half`: a folder for a copy of it. `fault` hears what can't be read just now.
 */
export async function oldSchedules(old: string, half: string, fault: (error: unknown) => void): Promise<Named[]> {
	const found: Named[] = [];
	let rows: Row[] = [];
	try {
		rows = await rowsOf(join(old, "data", "db", "cron.db"), half);
	} catch (error) {
		if (!(error instanceof Broken)) fault(error);
		else found.push({ id: "cron.db", rest: { what: "the list of schedules", why: `${error.message} ${NONE}` } });
	}
	const folder = join(old, "cron");
	const names = (await ifThere(readdir(folder, { recursive: true }), [])).map((name) => name.replaceAll("\\", "/")).sort();
	for (const name of names) {
		if (!/\.(cron|event)\.md$/.test(name) || name.split("/").includes("reports")) continue;
		const file = join(folder, name);
		const row = rows.find((one) => `/${text(one.source_path).replaceAll("\\", "/")}`.endsWith(`/${name}`));
		rows = rows.filter((one) => one !== row);
		const title = basename(name).replace(/\.(cron|event)\.md$/, "");
		try {
			const { head, words } = parts(await readFile(file, "utf8"));
			const field = (key: string) => new RegExp(`^${key}:[ \\t]*(["']?)(.*?)\\1[ \\t]*\\r?$`, "m").exec(head)?.[2] ?? "";
			const when = field("schedule") || field("event") || (head && name.endsWith(".event.md") ? "an event" : "");
			if (!when) throw new Broken("It doesn't say when it runs.");
			const on = !/^false$/i.test(field("enabled")) && (!row || isOn(row));
			found.push({ id: name, rest: restOf(field("title") || title, when, words, on, file) });
		} catch (error) {
			const why = error instanceof Broken ? error.message : "It can't be read.";
			found.push({ id: name, rest: { what: `the schedule "${title}"`, why: `${why} It is still in ${file}. ${NONE}` } });
		}
	}
	for (const row of rows) {
		// One that has run its single time is done.
		if (Number(row.removed) || (row.trigger_kind === "one_off" && row.last_run_at)) continue;
		const id = text(row.spec_id);
		const when = text(row.schedule_expr) || text(row.event_type) || (row.trigger_kind === "one_off" ? "once" : "");
		found.push({ id, rest: restOf(text(row.title) || id, when, text(row.prompt), isOn(row)) });
	}
	return found;
}

const isOn = (row: Row) => Number(row.enabled) === 1 && !Number(row.removed);

function restOf(name: string, when: string, message: string, on: boolean, file = ""): Rest {
	const line = message.trim().split(/\r?\n/)[0];
	const beginning = line.length > BEGINNING || line !== message.trim() ? `${line.slice(0, BEGINNING).trimEnd()} …` : line;
	const why = [
		on ? "" : "It was off.", when && `It ran by "${when}".`, beginning && `Its first message: "${beginning}".`,
		file && `It is still in ${file}.`, NONE,
	].filter(Boolean).join(" ");
	return { what: `the schedule "${name}"`, why, ...(on && { stopped: true }) };
}

/** Read from a copy: where a database stands, SQLite leaves files beside it, also when it only reads. */
async function rowsOf(file: string, half: string): Promise<Row[]> {
	const state = async () => (({ size, mtimeMs }) => `${size} ${mtimeMs}`)(await stat(file));
	const before = await ifThere(state(), null);
	if (before === null) return [];
	const copy = join(half, "cron.db");
	await rm(half, { recursive: true, force: true });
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
