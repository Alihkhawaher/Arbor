/**
 * The connectors there are: the folders in Arbor's own, and what is kept of each. A connector's code runs in its tests and its
 * actions only; what the actions are is kept from the last test that passed, for the files as they were then. With other files it
 * doesn't count.
 */

import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { type Fields, JsonFile } from "../util";
import { type Action, gapsOf, kindOf, type Manifest, manifestOf, testFiles } from "./format";
import { isLooser, type Protection, protectionOf } from "./guards";
import { type Home, runJob, runTests } from "./process";

const TEST_TIME = 3 * 60_000;
const DESCRIBE_TIME = 20_000;
/** Versions of what came with Arbor before. Where one of them is still as it came, the new one takes its place. */
export const BEFORE = ["d984882b77caa6236f9585dc392b9549c2b8724fbf0d50ecc56919ddfd829cbe"];

interface Kept {
	tested: string; // The files that passed, as one hash,
	files?: Sums; // and each of them.
	actions: Action[]; gaps: string[];
	off?: boolean;
	seen: Record<string, Protection>; // The strictest of each action.
}

type Sums = Record<string, string>;

export interface Entry extends Manifest {
	name: string; folder: string; on: boolean;
	actions: Action[]; gaps: string[];
	/** Why nothing of it runs now; empty when it does. */
	held: string;
}

export class Shelf {
	readonly folder: string;
	private readonly kept: JsonFile;
	private readonly hashes = new Map<string, { stamp: string; hash: string; sums: Sums }>();

	constructor(private readonly home: Home) {
		this.folder = home.folder;
		this.kept = new JsonFile(join(home.data, "connectors-kept.json"));
	}

	/** Puts the connector that comes with Arbor there, once: whoever takes it away has seen the last of it. */
	async bring(name: string, signal: AbortSignal): Promise<void> {
		const to = join(this.folder, name);
		const isThere = existsSync(to);
		if (isThere ? !BEFORE.includes(this.hash(to).hash) : name in this.kept.read()) return;
		cpSync(join(this.home.files, "connectors", name), to, { recursive: true });
		await this.test(name, signal);
	}

	private keptOf(name: string): Kept {
		return { tested: "", actions: [], gaps: [], seen: {}, ...(this.kept.read() as Record<string, Partial<Kept>>)[name] };
	}

	private keep(name: string, change: Partial<Kept>): void {
		this.kept.change((all) => {
			all[name] = { ...this.keptOf(name), ...change };
		});
	}

	list(): Entry[] {
		const root = this.folder;
		let names: string[] = [];
		try {
			names = readdirSync(root, { withFileTypes: true }).filter(
				(entry) => entry.isDirectory() && !/^[._]/.test(entry.name)
			).map((entry) => entry.name);
		} catch {
			mkdirSync(root, { recursive: true });
		}
		return names.sort().map((name) => this.entry(name)).filter((entry) => entry !== null);
	}

	get(name: string): Entry | null {
		return /^[^\\/.][^\\/]*$/.test(name) ? this.entry(name) : null;
	}

	private entry(name: string): Entry | null {
		const folder = join(this.folder, name);
		const files = filesOf(folder);
		if (!files.some(([file]) => file === "actions.mjs" || file === "connector.json")) return null;
		const manifest = manifestOf(folder);
		const kept = this.keptOf(name);
		const { hash, sums } = this.hash(folder, files);
		const isTested = kept.tested === hash;
		const now = !kept.tested ? "It is new." : `It was changed since its tests passed${kept.files ? ` (${
			changed(kept.files, sums)}). What it writes itself belongs in ctx.dataDir` : ""}.`;
		const fault = !/^[a-z0-9][a-z0-9-]{0,63}$/.test(name) ? "Its folder's name must be lower-case letters, digits and \"-\"."
			: manifest.fault || (
				isTested ? "" : `${now} Run connectors_test for ${name} first.`
			);
		return {
			...manifest, title: manifest.title || name, name, folder, on: !kept.off,
			held: kept.off ? "The user turned it off." : fault,
			actions: kept.actions, gaps: isTested ? kept.gaps : [fault],
		};
	}

	private hash(folder: string, files = filesOf(folder)): { hash: string; sums: Sums } {
		const stamp = files.flat().join("|");
		const known = this.hashes.get(folder);
		if (known?.stamp === stamp) return known;
		const all = createHash("sha256");
		const sums: Sums = {};
		for (const [file] of files) {
			const bytes = readFileSync(join(folder, file));
			all.update(`${file}\0${bytes.length}\0`).update(bytes);
			sums[file] = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
		}
		const now = { stamp, hash: all.digest("hex"), sums };
		this.hashes.set(folder, now);
		return now;
	}

	/** Runs its tests and reads its actions. When all goes well it counts from now on. */
	async test(name: string, signal: AbortSignal): Promise<{ ok: boolean; output: string; entry: Entry }> {
		const before = this.get(name);
		if (!before) throw new Error(`There is no connector ${name} in ${this.folder}.`);
		const { folder } = before;
		const manifest = manifestOf(folder);
		if (manifest.fault) return { ok: false, output: manifest.fault, entry: before };
		const { hash, sums } = this.hash(folder);
		const tests = testFiles(folder);
		if (!tests.length) return { ok: false, output: "It has no tests: write tests/<name>.test.mjs.", entry: before };
		const { passed, output } = await runTests(this.home, tests, folder, TEST_TIME, signal);
		if (!passed) return { ok: false, output, entry: before };
		const said = await runJob(this.home, {
			request: { op: "describe", file: join(folder, "actions.mjs") }, folder, time: DESCRIBE_TIME, signal, log: () => {},
		});
		if (said.type !== "result") return { ok: false, output: `actions.mjs can't be read: ${said.text}`, entry: before };
		const raw = said.value as Action[];
		const names = new Set<string>();
		const actions = raw.map((action) => {
			const fault = action.fault ?? (names.has(action.name) ? "two actions have this name" : undefined);
			names.add(action.name);
			const kind = kindOf(manifest, action.name, action.kind);
			return { ...action, fault, kind, byName: (action.kind === "read" && kind !== "read") || undefined };
		});
		if (!actions.length) return { ok: false, output: "actions.mjs has no actions.", entry: before };
		const after = this.hash(folder);
		if (hash !== after.hash)
			return {
				ok: false, entry: before,
				output: `Its files were changed while the tests ran: ${changed(sums, after.sums)}. If the tests wrote that, have `
					+ `them `
					+ "write to the temp folder, and an action to ctx.dataDir: what stands beside the code counts as code. Then "
					+ `run `
					+ `them again.`,
			};
		const { seen } = this.keptOf(name);
		for (const action of actions) {
			const now = protectionOf(action);
			if (!action.fault && (now.guard || now.kind === "destructive") && !isLooser(seen[action.name], now))
				seen[action.name] = now;
		}
		const kinds: Fields = Object.fromEntries(raw.map((action) => [action.name, action.kind]));
		this.keep(name, { tested: hash, files: sums, actions, gaps: gapsOf(folder, manifest, actions, kinds), seen });
		return { ok: true, output, entry: this.get(name)! };
	}

	/** The guard an action had, when it has less than that now. */
	loosened(entry: Entry, action: Action): Protection | null {
		const before = this.keptOf(entry.name).seen[action.name];
		return isLooser(before, protectionOf(action)) ? before : null;
	}

	/** The user agreed to what it has now. */
	accept(entry: Entry, action: Action): void {
		this.keep(entry.name, { seen: { ...this.keptOf(entry.name).seen, [action.name]: protectionOf(action) } });
	}

	setOn(name: string, on: boolean): void {
		if (!this.get(name)) throw new Error(`There is no connector ${name} any more.`);
		this.keep(name, { off: on ? undefined : true });
	}
}

/** The files that came, went or are others now. */
function changed(before: Sums, now: Sums): string {
	const names = [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((name) => before[name] !== now[name]);
	return names.slice(0, 5).join(", ") + (names.length > 5 ? ` and ${names.length - 5} more` : "");
}

/**
 * Every file of a connector that its code can load (`runner.mjs` refuses all others), with its time and size, in one order on every
 * system.
 */
function filesOf(folder: string): [string, string][] {
	const found: [string, string][] = [];
	const walk = (at: string, depth: number) => {
		for (const entry of readdirSync(at, { withFileTypes: true })) {
			const path = join(at, entry.name);
			if (entry.isDirectory()) {
				if (depth < 6 && !["node_modules", ".git"].includes(entry.name)) walk(path, depth + 1);
			} else if (entry.isFile()) {
				const { mtimeMs, size } = statSync(path);
				found.push([relative(folder, path).replaceAll("\\", "/"), `${mtimeMs} ${size}`]);
			}
		}
	};
	try {
		walk(folder, 0);
	} catch {
		return []; // It went away meanwhile.
	}
	return found.sort(([one], [other]) => (one < other ? -1 : 1));
}
