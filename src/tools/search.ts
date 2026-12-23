/** The tools that search the contents of files, and find files by their names. */

import { stat } from "node:fs/promises";
import { statSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { Args, Check, Tool, ToolContext } from "../api";
import { count, neededText, oneLine, schema, textOf } from "./args";
import { isFar, pathOf, shown, slashes } from "./files";
import { asksToRead } from "./places";
import { needs, notThere } from "./read";
import { fitting, walk } from "./walk";
import { keptIn } from "./ignore";

const MOST_FOUND = 100;
const MOST_NAMES = 200;
const SECONDS = 30;
const BATCH = 250;

interface Found {
	matches: number;
	files: number;
	lines: string[]; // `path:line: text`, the first of them.
}

/** The code of a worker: it stands alone, as only its text gets there. It reads files into one buffer, which is what takes the time. */
function reader(): void {
	const fs = process.getBuiltinModule("node:fs");
	const { parentPort } = process.getBuiltinModule("node:worker_threads");
	let buffer = Buffer.allocUnsafeSlow(1 << 20);
	const read = (path: string): string => {
		const file = fs.openSync(path, "r");
		try {
			let size = fs.readSync(file, buffer, 0, buffer.length, 0);
			if (size === buffer.length) {
				const whole = Math.min(fs.fstatSync(file).size, 1 << 28);
				if (whole > size) buffer = Buffer.allocUnsafeSlow(whole + 1);
				size = fs.readSync(file, buffer, 0, buffer.length, 0);
			}
			if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString("utf16le", 2, size);
			return buffer.subarray(0, Math.min(size, 8_000)).includes(0) ? "" : buffer.toString("utf8", 0, size);
		} finally {
			fs.closeSync(file);
		}
	};
	parentPort?.on("message", ({ files, pattern, most }: { files: string[]; pattern: string; most: number }) => {
		const wanted = new RegExp(pattern, "gim");
		const found = { matches: 0, files: 0, lines: [] as string[] };
		for (const path of files) {
			let text = "";
			try {
				text = read(path);
			} catch {} // Closed to us, or gone meanwhile.
			wanted.lastIndex = 0;
			let [line, counted, before] = [1, 0, found.matches];
			for (let match = text ? wanted.exec(text) : null; match; match = wanted.exec(text)) {
				found.matches++;
				const start = text.lastIndexOf("\n", match.index - 1) + 1;
				const end = text.indexOf("\n", match.index) < 0 ? text.length : text.indexOf("\n", match.index);
				if (found.lines.length < most) {
					for (let at = text.indexOf("\n", counted); at >= 0 && at < start; at = text.indexOf("\n", at + 1)) line++;
					counted = start;
					const from = Math.max(start, match.index - 150);
					found.lines.push(`${path}:${line}: ${text.slice(from, Math.min(end, from + 300)).trim()}`);
				}
				// Each line counts once.
				if (end >= text.length) break;
				wanted.lastIndex = Math.max(end + 1, wanted.lastIndex);
			}
			if (found.matches > before) found.files++;
		}
		parentPort?.postMessage(found);
	});
}

let resting: Worker[] = [];
let timer: NodeJS.Timeout | undefined;
/** Workers of the last search serve the next one; after a minute without one they end. */
function rest(workers: Worker[]): void {
	resting.push(...workers);
	clearTimeout(timer);
	timer = setTimeout(endWorkers, 60_000);
	timer.unref();
}
export function endWorkers(): void {
	for (const worker of resting) void worker.terminate();
	resting = [];
}

async function searched(files: string[], pattern: string, signal: AbortSignal): Promise<Found> {
	const most = Math.min(Math.max(2, Math.ceil(availableParallelism() / 2)), 16, Math.ceil(files.length / BATCH));
	const workers = Array.from({ length: most }, () => {
		const worker = resting.pop() ?? new Worker(`(${reader})()`, { eval: true });
		worker.unref();
		return worker;
	});
	const parts: Found[] = [];
	let next = 0;
	let stop = (): void => {};
	const limit = new Promise<never>((_, reject) => {
		const late = setTimeout(() => reject(new Error(`The search took longer than ${SECONDS} seconds and was stopped. Make the pattern simpler, or search a smaller folder.`)), SECONDS * 1000);
		const onStop = () => reject(new Error("The user stopped this call."));
		signal.addEventListener("abort", onStop, { once: true });
		stop = () => {
			clearTimeout(late);
			signal.removeEventListener("abort", onStop);
		};
	});
	const work = (worker: Worker) => new Promise<void>((resolve, reject) => {
		let part = 0;
		const give = () => {
			if (next * BATCH >= files.length) return resolve();
			part = next++;
			worker.postMessage({ files: files.slice(part * BATCH, (part + 1) * BATCH), pattern, most: MOST_FOUND });
		};
		worker.removeAllListeners();
		worker.on("message", (found: Found) => {
			parts[part] = found;
			give();
		});
		worker.on("error", reject);
		give();
	});
	try {
		await Promise.race([Promise.all(workers.map(work)), limit]);
		rest(workers);
	} catch (error) {
		for (const worker of workers) void worker.terminate();
		throw error;
	} finally {
		stop();
	}
	const sum = (one: (part: Found) => number) => parts.reduce((all, part) => all + one(part), 0);
	return { matches: sum((part) => part.matches), files: sum((part) => part.files),
		lines: parts.flatMap((part) => part.lines).slice(0, MOST_FOUND) };
}

/** Where to look: the folder or file in the call, and the part of a pattern before its first wildcard. */
function placeIn(args: Args, { session }: ToolContext, pattern = ""): { place: string; rest: string } {
	const parts = slashes(pattern).split("/");
	const wild = parts.findIndex((part) => /[*?[{]/.test(part));
	const fixed = parts.slice(0, wild < 0 ? parts.length - 1 : Math.min(wild, parts.length - 1));
	const folder = pathOf(session.folder, textOf(args, "path")?.trim() || ".");
	const place = fixed.length ? pathOf(folder, fixed.join("/") || "/") : folder;
	return { place, rest: parts.slice(fixed.length).join("/") };
}

function checked(what: string, place: string, context: ToolContext): Check {
	const { folder } = context.session;
	if (keptIn(folder).has(place)) throw new Error(`The project keeps ${shown(folder, place)} from you by its .arborignore. Go on without it.`);
	const where = place === folder ? "" : ` in ${shown(folder, place)}`;
	return { title: `${what}${where}`, inPlan: true, changes: [], needs: needs(asksToRead(context, place)) };
}

export const searchTool: Tool = {
	name: "grep_search",
	about: "Searches the contents of files with a regular expression (as in JavaScript; upper and lower case alike), leaving out what .gitignore names. To find foo( write foo\\(. Gives path:line: text.",
	schema: schema({
		pattern: ["string", "The regular expression."],
		"path?": ["string", "The folder or file to search; the session's folder when missing."],
		"glob?": ["string", "Only files with such names: *.ts or src/**/*.py."],
	}),
	kind: "read",
	also: ["search_codebase", "grep", "search_file_content", "search_files", "search", "codebase_search"],
	check: (args, context) => checked(`Search for ${oneLine(neededText(args, "pattern"), 60)}`, placeIn(args, context).place,
		context),
	async run(args, context) {
		const { folder } = context.session;
		const pattern = neededText(args, "pattern");
		try {
			new RegExp(pattern, "gim");
		} catch (error) {
			throw new Error(`${(error as Error).message}. Put a \\ before signs that are meant as they are: ( ) [ ] { } . * + ? | ^ $ \\`);
		}
		const { place } = placeIn(args, context);
		const found = statSync(place, { throwIfNoEntry: false });
		if (!found) throw notThere(place);
		const names = textOf(args, "glob")?.trim();
		const fits = names ? fitting(names) : () => true;
		const top = `${slashes(place).replace(/\/$/, "")}/`;
		const files = found.isDirectory() ? (await walk(place, folder, context.signal)).filter((path) => fits(path.slice(top.length))).sort()
			: [slashes(place)];
		const { matches, files: withSome, lines } = files.length ? await searched(files, pattern, context.signal)
			: { matches: 0, files: 0, lines: [] };
		if (!matches) return { ok: true, text: `No match for ${pattern} in ${count(files.length, "file")}${names ? ` that fit ${names}` : ""}.` };
		// Paths as they are shown elsewhere: from the session's folder on.
		const own = `${slashes(folder)}/`;
		const all = lines.map((line) => (line.startsWith(own) ? line.slice(own.length) : line));
		const rest = matches > lines.length ? `\n[These are the first ${lines.length}. Make the pattern narrower, or give a path or a glob.]` : "";
		return { ok: true, text: `${count(matches, "match", "matches")} in ${count(withSome, "file")}.\n${all.join("\n")}${rest}` };
	},
};

export const findTool: Tool = {
	name: "glob",
	about: "Finds files by a pattern of names, such as **/*.toml or src/**/test_*.py, the newest first, leaving out what .gitignore names.",
	schema: schema({ pattern: ["string", "The pattern. One without a / fits names in any folder."],
		"path?": ["string", "The folder to look in; the session's folder when missing."] }),
	kind: "read",
	also: ["find_files", "file_search", "list_files"],
	check: (args, context) => checked(`Find ${oneLine(neededText(args, "pattern"), 60)}`,
		placeIn(args, context, neededText(args, "pattern")).place, context),
	async run(args, context) {
		const { folder } = context.session;
		const pattern = neededText(args, "pattern");
		const { place, rest } = placeIn(args, context, pattern);
		const top = `${slashes(place).replace(/\/$/, "")}/`;
		const fits = fitting(rest || "**");
		const isThere = isFar(place) || statSync(place, { throwIfNoEntry: false })?.isDirectory();
		const all = isThere ? (await walk(place, folder, context.signal)).filter((path) => fits(path.slice(top.length))) : [];
		if (!all.length) return { ok: true, text: `No file fits ${pattern} in ${shown(folder, isThere ? place : pathOf(folder, textOf(args, "path") ?? "."))}. Files that .gitignore names are left out.` };
		// When there are too many to look at, their names have to do.
		const times = all.length > 10_000 ? null
			: new Map(await Promise.all(all.map(async (path): Promise<[string, number]> =>
			[path, (await stat(path).catch(() => null))?.mtimeMs ?? 0])));
		all.sort((a, b) => (times ? (times.get(b) ?? 0) - (times.get(a) ?? 0) : 0) || (a < b ? -1 : 1));
		const note = all.length > MOST_NAMES ? `\n[${MOST_NAMES} of ${all.length}: make the pattern narrower.]` : "";
		return { ok: true, text: all.slice(0, MOST_NAMES).map((path) => shown(folder, path)).join("\n") + note };
	},
};
