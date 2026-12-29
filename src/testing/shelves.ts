/** What the made-up library has in its vault, its history and its folders. All of it can be worked with, as the real ones can. */

import type { Changed, Event, FileEntry, Files, GitMark, History, HistoryRow, Moved, Notice, Notices, SecretKind, Vault, VaultEntry, VaultSync, VaultUse } from "../api";
import { SECRET_FIELDS } from "../api";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
type Tell = (event: Event) => void;

const BY_USE = "Arbor asks each time it fills this in.";
const SAYS: Record<SecretKind, string> = {
	login: `${BY_USE} Afterwards the site stays signed in, for every session, until you sign out there.`, card: BY_USE,
	key: "Arbor asks at each call. The connector's code has the key for that call.", note: "",
};

/** A Windows app where nobody says yes or no: it shows its number until it is cancelled. */
export function madeUpSync(tell: Tell): VaultSync {
	let now: Awaited<ReturnType<VaultSync["state"]>>["now"] = null;
	const set = (next: typeof now) => {
		now = next;
		tell({ type: "changed", what: "vault" });
	};
	return { state: async () => ({ can: true, why: "", now, last: null }), start: async () => set({ step: "asks", number: "4827" }), cancel: async () => set(null), seen: async () => {} };
}

export function madeUpVault(tell: Tell, now = Date.now()): Vault {
	const entry = (name: string, label: string, kind: SecretKind, more: Partial<VaultEntry> = {}): VaultEntry => ({
		name, label, kind, of: "user", open: {}, about: "", ask: kind === "note" ? null : false, says: SAYS[kind], changed: now - 90 * DAY, used: null, ...more,
	});
	const own = { ask: null, says: "" };
	const entries = [
		entry("harbour/admin", "Harbour admin", "login", { open: { site: "https://harbour.example", user: "mira@example.org" }, ask: true, used: now - 45 * MINUTE }),
		entry("co-op", "Seed co-op", "login", { open: { site: "https://shop.example", user: "library" }, used: now - 3 * DAY }),
		entry("post", "مكتب البريد", "login", { open: { site: "https://post.example:8443", user: "mira" } }),
		entry("library/card", "The library's card", "card", { open: { holder: "Mira Holm", until: "08/29", last4: "4242" }, ask: true, about: "allowed on shop.example", used: now - 9 * DAY }),
		entry("mail/account", "The library's mail server", "key", { used: now - 40 * MINUTE }),
		entry("connectors/weather/key", "Weather", "key", { ask: true }),
		entry("shed/alarm", "The alarm in the shed", "note"),
		entry("broken/key", "An old key", "key", { about: "It can't be opened: it is damaged. Type it in again, or remove it.", ...own }),
		entry("provider/harbour/key", "Harbour gateway", "key", { of: "server", about: "only for harbour.example", ...own, used: now - 3 * MINUTE }),
		entry("mcp/harbour-log/sign-in", "harbour-log", "key", { of: "mcp", about: "only for log.example.org", ...own, used: now - DAY }),
		entry("media/key", "Pictures and speech", "key", { of: "arbor", ...own }),
	];
	const values = new Map(entries.flatMap(({ name, kind }) => SECRET_FIELDS[kind].hidden.map((field) => [`${name} ${field}`, field === "number" ? "4000001234564242" : field === "text" ? "Left of the door,\nthe small key." : "made-up-secret"])));
	const log: VaultUse[] = [
		{ at: now - 3 * MINUTE, name: "provider/harbour/key", did: "read", who: "Harbour gateway", to: "", session: null },
		{ at: now - 40 * MINUTE, name: "mail/account", did: "read", who: "the connector mail", to: "", session: "late" },
		...["read", "allowed"].map((did) => ({ at: now - 45 * MINUTE, name: "harbour/admin", did, who: "the browser", to: "https://harbour.example", session: "slow" })),
		{ at: now - DAY, name: "library/card", did: "refused", who: "the browser", to: "https://cards.example", session: "slow" },
		...["read", "allowed"].map((did) => ({ at: now - 9 * DAY, name: "library/card", did, who: "the browser", to: "https://shop.example", session: "done" })),
		{ at: now - 90 * DAY, name: "harbour/admin", did: "added", who: "you", to: "", session: null },
	];
	const wrote = (name: string, did: string) => {
		log.unshift({ at: Date.now(), name, did, who: "you", to: "", session: null });
		if (did !== "shown") tell({ type: "changed", what: "vault" });
	};
	const find = (name: string) => {
		const found = entries.find((each) => each.name === name);
		if (!found) throw new Error("There is no such secret any more.");
		return found;
	};
	const fill = (one: VaultEntry, fields: Record<string, string>) => {
		const { open, hidden } = SECRET_FIELDS[one.kind];
		for (const [field, value] of Object.entries(fields)) {
			if ((hidden as readonly string[]).includes(field)) value ? values.set(`${one.name} ${field}`, value) : values.delete(`${one.name} ${field}`);
			else if (!(open as readonly string[]).includes(field)) throw new Error(`${one.label} has no field "${field}".`);
			else if (value) one.open[field] = value;
			else delete one.open[field];
		}
		if (fields.number) one.open.last4 = fields.number.slice(-4);
	};
	return {
		list: async () => structuredClone(entries).sort((a, b) => a.label.localeCompare(b.label)),
		async add({ name = "", label, kind, fields, ask = kind === "card" }) {
			const called = name || label.toLowerCase().replace(/[^a-z\d]+/g, "-");
			if (entries.some((each) => each.name === called)) throw new Error(`There is a "${called}" already.`);
			const made = entry(called, label || called, kind, { ask: kind === "note" ? null : ask, changed: Date.now() });
			fill(made, fields);
			entries.push(made);
			wrote(called, "added");
			return called;
		},
		async change(name, { label, fields = {}, ask }) {
			const one = find(name);
			fill(one, fields);
			if (label !== undefined) one.label = label || name;
			if (ask !== undefined) one.ask = ask;
			wrote(name, "changed");
		},
		async remove(name) {
			entries.splice(entries.indexOf(find(name)), 1);
			wrote(name, "removed");
		},
		async reveal(name, field) {
			const { kind } = find(name);
			wrote(name, "shown");
			if (kind === "login" && field === "code") return "492 039";
			return values.get(`${name} ${field}`) ?? "";
		},
		openKey: async () => null,
		log: async (before, name) => log.filter((use) => use.at < (before ?? Infinity) && (!name || use.name === name)),
	};
}

const DIFF = "--- a/src/due.ts\n+++ b/src/due.ts\n@@ -15,3 +15,3 @@\n \tconst due = new Date(from);\n-\tdue.setMonth(due.getMonth() + months);\n+\tdue.setMonth(due.getMonth() + months, 1);\n \treturn due;\n";

/** Today, yesterday and some weeks back: 420 rows of sessions that are there and of one that is gone. */
export function madeUpHistory(tell: Tell, now = Date.now()): History {
	const rows: HistoryRow[] = [];
	const add = (minutes: number, session: string | null, title: string, kind: HistoryRow["kind"], what: string, more: Partial<HistoryRow> = {}) =>
		void rows.push({ id: `h${rows.length}`, at: now - minutes * MINUTE, session, item: 8, title, project: "seeds", kind, what, state: "done", changed: [], more: 0, to: [], secrets: [], by: "itself", ...more });
	const file = (path: string, added: number, removed: number, state: "new" | "changed" | "gone" = "changed"): Changed => ({ kind: "file", name: path, path, state, added, removed, kept: true });
	const other = (kind: Changed["kind"], name: string, path: string | null, added: number, removed: number, state: Changed["state"] = "changed"): Changed => ({ kind, name, path, state, added, removed, kept: true });
	const spring = ["spring", "Get the reminder ready for spring"] as const, late = ["late", "Loans end a day late"] as const;
	const slow = ["slow", "Why the search is slow with umlauts"] as const, gone = ["gone", "Move the prices to one file"] as const;
	add(1, ...spring, "edit", "Write reminder.ar.html", { changed: [file("src/reminders/templates/reminder.ar.html", 64, 0, "new")], by: "bypass" });
	add(4, ...spring, "command", "npm run preview", { by: "bypass" });
	add(6, ...late, "edit", "Edit test/due.test.ts", { changed: [file("test/due.test.ts", 4, 0)] });
	add(7, ...late, "edit", "Edit src/due.ts", { changed: [file("src/due.ts", 1, 1)] });
	add(9, ...late, "command", "Files that this turn's commands changed", { changed: [file("package.json", 1, 0), file("package-lock.json", 212, 3)] });
	add(9, ...late, "command", "npm install --save-dev vitest", { by: "user", to: ["registry.example.org"] });
	add(12, ...late, "command", "npm test -- --watch", { by: "earlier", state: "stopped" });
	add(45, ...slow, "browser", "Sign in on harbour.example", { by: "user", to: ["harbour.example"], secrets: ["Harbour admin"] });
	add(46, ...slow, "browser", "Upload tides-2027.csv to harbour.example", { by: "user", to: ["harbour.example"] });
	add(50, ...slow, "back", "Brought back src/search.ts", { changed: [file("src/search.ts", 12, 31)], by: "user" });
	add(55, ...slow, "session", "Change your rules", { by: "bypass", changed: [other("rules", "Your rules", null, 2, 1)] });
	add(56, ...slow, "edit", "Edit SKILL.md", { by: "bypass", changed: [other("skill", "release", "/made-up/home/.arbor/skills/release/SKILL.md", 9, 2), other("skill", "release", "/made-up/home/.arbor/skills/release/steps.md", 30, 0, "new")] });
	add(57, ...slow, "connector", "Save the connector tides", { by: "user", changed: [other("connector", "tides", "/made-up/home/.arbor/connectors/tides/index.mjs", 14, 6), other("a later kind", "Something new", null, 1, 0)] });
	add(58, null, "", "own", "Changed the server tides", { project: null, item: 0, by: "user", changed: [other("server", "tides", null, 1, 1), other("server", "The key of tides", null, 0, 0)] });
	add(1500, ...gone, "command", "git push origin prices", { by: "user", to: ["git.example.org/seeds/library"] });
	add(1504, ...gone, "edit", "Delete old/prices.csv", { by: "user", changed: [file("old/prices.csv", 0, 310, "gone")] });
	add(1520, ...gone, "command", "npm run build", { by: "setting", state: "failed" });
	add(1530, ...gone, "edit", "Edit 7 files", { changed: Array.from({ length: 7 }, (_, at) => file(`src/prices/part-${at + 1}.ts`, 17 + at, 12)) });
	add(1540, ...gone, "command", "Files that this turn's commands changed", { changed: Array.from({ length: 100 }, (_, at) => file(`packages/part-${at}/index.ts`, 3, 1)), more: 2140 });
	add(3000, "catalogue", "Read the old catalogue", "mcp", "tides: note", { by: "earlier", project: null, to: ["the MCP server tides"] });
	for (let at = 0; at < 405; at++) add(4000 + at * 90, (at % 3 ? late : slow)[0], (at % 3 ? late : slow)[1], at % 2 ? "edit" : "command", at % 2 ? `Edit src/part-${at}.ts` : `npm test ${at}`, at % 2 ? { changed: [file(`src/part-${at}.ts`, at % 9, at % 4)] } : { by: "earlier" });
	const find = (id: string) => {
		const row = rows.find((each) => each.id === id);
		if (!row) throw new Error("This row is gone.");
		return row;
	};
	const look = async (id: string, at: number) => {
		const { session, changed } = find(id);
		const one = changed[at];
		if (!one) throw new Error("This change is gone.");
		const { state, name, path } = one;
		const says = session === "spring" ? "This session works just now. It can be brought back when it rests."
			: path === "package-lock.json" ? "Something else has changed this file since, so it stays as it is."
			: state === "gone" ? "It comes back out of the recycle bin." : `Back to how it was before your message of 14:55. Its later changes in this session go too. You can undo it.`;
		return { can: session !== "spring" && path !== "package-lock.json", says, change: state === "gone" ? "" : DIFF.replaceAll("src/due.ts", name) };
	};
	return {
		async list({ words = "", project, session, who, only, kind }, before) {
			const found = rows.filter((row) => (!project || row.project === project) && (!session || row.session === session)
				&& (only === "changes" ? row.changed.length : only === "commands" ? row.kind === "command" : only === "left" ? row.to.length : true)
				&& (!who || (who === "user") === (row.kind === "back" || row.kind === "own"))
				&& (!kind || row.changed.some((one) => one.kind === kind))
				&& [row.what, row.title, ...row.to, ...row.changed.map(({ name }) => name)].join("\n").toLowerCase().includes(words.toLowerCase()));
			const from = before === null ? 0 : found.findIndex(({ id }) => id === before) + 1;
			return { rows: structuredClone(found.slice(from, from + 200)), more: found.length > from + 200 };
		},
		look,
		async bringBack(id, at) {
			const { can, says } = await look(id, at);
			if (!can) throw new Error(says);
			const row = find(id);
			rows.unshift({ ...row, id: `b${rows.length}`, at: Date.now(), kind: "back", what: `Brought back ${row.changed[at].name}`, state: "done", changed: [row.changed[at]], more: 0, to: [], secrets: [], by: "user" });
			tell({ type: "changed", what: "history" });
		},
		async forget(session) {
			rows.splice(0, rows.length, ...rows.filter((row) => session !== null && row.session !== session));
			tell({ type: "changed", what: "history" });
		},
	};
}

/** Below the project's folder, one in a line; a folder ends with "/". The sign before it is git's. */
const TREE = `
.arbor/
.arbor/skills/
.arbor/skills/release.md
.gitignore
I node_modules/
I dist/
I dist/app.js
assets/
assets/shelf.png
assets/knock.wav
assets/opening.mp4
docs/
docs/reminders.md
docs/loans.pdf
docs/الكتالوج.docx
src/
M src/due.ts
src/loan.ts
src/report.ts
src/style.css
src/app.tsx
src/reminders/
src/reminders/templates/
src/reminders/templates/reminder.en.html
U src/reminders/templates/reminder.ar.html
test/
A test/due.test.ts
prices.xlsx
backup.zip
seeds.db
icon.svg
package.json
package-lock.json
LICENSE
README.md
notes for spring.md
run.ps1
settings.yaml
letters.ttf
tides.py
main.rs`.trim().split("\n");

export function madeUpFiles(root: string, now = Date.now()): Files {
	const marks = new Map<string, GitMark>();
	const entry = (path: string, folder: boolean): FileEntry => {
		const name = path.slice(path.lastIndexOf("/") + 1);
		return { path, name, folder, link: name === "LICENSE", hidden: name.startsWith("."), size: folder ? 0 : 400 + ((path.length * 7919) % 90_000), changed: now - (path.length % 23) * DAY };
	};
	const all = new Map<string, FileEntry>();
	const put = (one: FileEntry) => void all.set(one.path, one);
	for (const folder of ["/made-up", root, "/made-up/catalogue", "/made-up/mail"]) put(entry(folder, true));
	for (const line of TREE) {
		const [, git, path] = /^(?:([MAUI]) )?(.+)$/.exec(line) ?? [];
		const whole = `${root}/${path.replace(/\/$/, "")}`;
		put(entry(whole, path.endsWith("/")));
		if (git) marks.set(whole, git as GitMark);
	}
	const parent = (path: string) => path.slice(0, path.lastIndexOf("/"));
	const below = (path: string) => [...all.values()].filter((each) => each.path === path || each.path.startsWith(`${path}/`));
	const free = (path: string) => {
		if (/[\\/:*?"<>|]/.test(path.slice(path.lastIndexOf("/") + 1)) || path.endsWith("/")) throw new Error("A name can't be empty or have any of these in it: \\ / : * ? \" < > |");
		if (all.has(path)) throw new Error(`There is a "${path.slice(path.lastIndexOf("/") + 1)}" already.`);
		return path;
	};
	const move = (from: string, to: string, keep = false) => {
		for (const each of below(from)) {
			if (!keep) all.delete(each.path);
			const there = to + each.path.slice(from.length);
			put({ ...entry(there, each.folder), size: each.size });
			marks.set(there, "U");
		}
	};
	const each = (paths: string[], work: (path: string) => string): Moved => {
		const moved: Moved = { done: [], not: [] };
		for (const path of paths) {
			try {
				if (!all.has(path)) throw new Error("It isn't there any more.");
				moved.done.push(work(path));
			} catch (error) {
				moved.not.push({ path, why: (error as Error).message });
			}
		}
		return moved;
	};
	return {
		places: async () => [{ path: "/made-up", name: "Home", drive: false }, { path: "/made-up/catalogue", name: "Documents", drive: false }, { path: "/", name: "This computer", drive: true }],
		async list(folder) {
			if (!all.get(folder)?.folder) throw new Error(`There is no folder ${folder}.`);
			return { found: [...all.values()].filter(({ path }) => parent(path) === folder), more: false };
		},
		marks: async (folder) => Object.fromEntries([...all.values()].filter(({ path }) => parent(path) === folder).flatMap(({ path, name }): [string, GitMark][] => {
			const mark = marks.get(path) ?? (below(path).some((one) => ["M", "A", "U"].includes(marks.get(one.path) ?? "")) ? "M" : undefined);
			return mark ? [[name, mark]] : [];
		})),
		search: async (folder, words) => ({ found: below(folder).filter(({ path, name }) => path !== folder && name.toLowerCase().includes(words.toLowerCase())), more: false }),
		async make(folder, name, isFolder) {
			const path = free(`${folder}/${name}`);
			put({ ...entry(path, isFolder), size: 0, changed: Date.now() });
			marks.set(path, "U");
			return path;
		},
		async rename(path, name) {
			const to = free(`${parent(path)}/${name}`);
			move(path, to);
			return to;
		},
		put: async (paths, folder, how) => each(paths, (path) => {
			if (`${folder}/`.startsWith(`${path}/`)) throw new Error("A folder can't go into itself.");
			const name = path.slice(path.lastIndexOf("/") + 1);
			let to = `${folder}/${name}`;
			for (let at = 2; how === "copy" && all.has(to); at++) to = `${folder}/${name.replace(/(\.[^.]+)?$/, ` (${at})$1`)}`;
			move(path, free(to), how === "copy");
			return to;
		}),
		bin: async (paths) => each(paths, (path) => {
			if (path.endsWith("/seeds.db")) throw new Error("Another program has it open.");
			for (const one of below(path)) all.delete(one.path);
			return path;
		}),
		stop: async () => {},
	};
}

/** What happened while the user looked at something else: four that are open, three of them new, and what was settled before. */
export function madeUpNotices(tell: Tell, now = Date.now()): Notices & { rows: Notice[] } {
	const notice = (id: string, kind: Notice["kind"], title: string, text: string, ago: number, more: Partial<Notice> = {}): Notice => ({
		id, kind, title, text, at: now - ago, since: now - ago, count: 1, session: null, schedule: null, project: null, seen: false, settled: false, ...more,
	});
	const old = { seen: true, settled: true };
	const rows = [
		notice("n6", "waits", "Longer loans in winter", "Asks: Which loans should be longer?", 6 * MINUTE, { session: "winter", project: "seeds" }),
		notice("n5", "schedule", "Read the old catalogue", "There is no folder /made-up/catalogue.", 90 * MINUTE, { schedule: "catalogue", count: 5, since: now - 3 * DAY }),
		notice("n4", "failed", "Read the old catalogue", "The server doesn't answer.", 26 * 60 * MINUTE, { session: "catalogue" }),
		notice("n3", "done", "Smaller pictures for the app", "It is done.", 27 * 60 * MINUTE, { session: "done", project: "seeds", seen: true }),
		notice("n2", "news", "Arbor is now 5.0.12", "See what is new.", 12 * DAY, old),
		...Array.from({ length: 250 }, (_, index) => notice(`o${index}`, "done", `Older work ${index + 1}`, "It is done.", (20 + index) * DAY, old)),
	];
	const change = (work: () => void) => (work(), tell({ type: "changed", what: "notices" }));
	return {
		rows,
		async list({ words = "", kind, project, since = 0, unseen, open }, before) {
			const found = rows.filter((row) => `${row.title} ${row.text}`.toLowerCase().includes(words.toLowerCase()) && (!kind || row.kind === kind) && (!project || row.project === project) && row.at >= since && !(unseen && row.seen) && !(open && row.settled));
			const from = found.findIndex(({ id }) => id === before) + 1;
			return { rows: structuredClone(found.slice(from, from + 200)), more: found.length > from + 200, fresh: rows.filter((row) => !row.seen && !row.settled).length };
		},
		async seen(about) {
			const now = rows.filter((row) => !row.seen && (about === "all" || ("ids" in about ? about.ids.includes(row.id) : row.session === about.session)));
			if (now.length) change(() => now.forEach((row) => (row.seen = true)));
		},
		put: async (key, { kind, title, text, ...more }) => change(() => rows.unshift(notice(key, kind, title, text, 0, more))),
		settle: async (key) => change(() => rows.filter(({ id }) => id === key).forEach((row) => (row.settled = true))),
	};
}
