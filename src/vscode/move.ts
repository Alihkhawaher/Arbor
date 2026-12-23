/**
 * Once, at the first start: what the user had in the Arbor before this one comes along. The old files stay as they are. Each
 * step can be done again, so a move that broke off begins anew; what is broken is left out and named at the end.
 */

import { existsSync } from "node:fs";
import { cp, lstat, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fits, type KnownProvider, type Provider } from "../api";
import type { Arbor } from "../program";
import { list, object, oldSessions, readJson, text } from "./old";

export interface Move {
	/** Arbor's folder; the old Arbor's files are in `data` in it. */
	data: string;
	/** VS Code's folder for the extension, where the old Arbor had its connectors and oldest chats. */
	storage: string;
	/** The old Arbor's settings in VS Code. */
	setting(key: string): unknown;
	parts: Pick<Arbor, "backend" | "mcp" | "adopt">;
}

/** Providers that have another name now. One that isn't known here is moved as a server of the user's own, if it has an address. */
const NAMES: Record<string, string> = {
	"openai-compatible": "custom", openai: "custom", "openai-native": "openai", "vercel-ai-gateway": "vercel",
};
/** Fields of a provider that have another name now. */
const FIELDS: Record<string, string> = { key: "apiKey", url: "baseUrl", project: "projectId", token: "sessionToken" };
/** The old Arbor's settings in VS Code, and what they are called here. One that isn't there any more stays behind. */
const SETTINGS: [old: string, now: string][] = [
	["memory.enabled", "memory.on"], ["connectors.timeoutSeconds", "connectors.time"], ["media.baseUrl", "media.server"],
	["media.outputFolder", "media.folder"], ["media.ffmpegPath", "media.ffmpeg"],
];

/** Gives what the user should know, in one or two sentences; nothing when there was nothing to move. */
export async function moveOver({ data, storage, setting, parts: { backend, mcp, adopt } }: Move): Promise<string> {
	const old = join(data, "data");
	const done = join(data, "moved.json");
	if (existsSync(done) || !existsSync(old)) return "";
	const lock = join(data, "moving");
	if (!(await take(lock))) return "";
	const problems: string[] = [];
	const attempt = async (what: string, step: () => Promise<unknown>) => {
		try {
			await step();
		} catch (error) {
			problems.push(`${what}: ${error instanceof Error ? error.message : error}`);
		}
	};
	const set = async (key: string, value: unknown) => {
		const { table, values } = await backend.settings();
		const known = table.find((one) => one.key === key);
		// What the user has set here already counts.
		if (known && fits(known, value) && values[key] === known.default) await backend.set(key, value);
	};
	/** From an old name of a provider to the provider here. */
	const providers = new Map<string, string>();
	const members = new Map<string, string>();
	let parents: Record<string, unknown> = {};
	let recorded: unknown[] = [];
	let sessions = 0;
	try {
		await attempt("Providers", async () => {
			const known = await backend.knownProviders();
			const there = new Set((await backend.providers()).map(({ id }) => id));
			const saved = object(await readJson(join(old, "settings", "providers.json")));
			for (const [id, entry] of Object.entries(object(saved.providers))) {
				await attempt(`Provider ${id}`, async () => {
					const settings = object(object(entry).settings);
					const { provider, secrets } = providerOf(id, settings, known);
					if (!there.has(provider.id)) await backend.saveProvider(provider, secrets);
					providers.set(id, provider.id);
					if (Object.keys(object(settings.headers)).length) throw new Error("its own headers are not sent any more");
				});
			}
			// The settings said "openai" where the engine said "openai-compatible".
			for (const [one, other] of [["openai", "openai-compatible"], ["openai-compatible", "openai"]]) {
				if (!providers.has(one) && providers.has(other)) providers.set(one, providers.get(other)!);
			}
			const last = text(saved.lastUsedProvider);
			const model = text(object(object(object(saved.providers)[last]).settings).model);
			if (providers.has(last) && model) await set("models.default", `${providers.get(last)}/${model}`);
		});
		await attempt("Settings", async () => {
			for (const [before, now] of SETTINGS) await set(now, setting(before));
		});
		await attempt("Projects", async () => {
			const kept = object(await readJson(join(old, "arbor", "projects.json")));
			const there = new Set((await backend.projects()).map(({ id }) => id));
			for (const project of list(kept.projects).map(object)) {
				const [id, name, folder] = [text(project.id), text(project.name), text(project.folder)];
				if (!id || !folder || there.has(id)) continue;
				// Its folder may be gone: then its sessions come without it.
				await attempt(`Project ${name}`, async () => there.add((await backend.saveProject({ id, name, folder })).id));
			}
			for (const [session, id] of Object.entries(object(kept.members)).filter(([, id]) => there.has(text(id)))) {
				members.set(session, text(id));
			}
		});
		await attempt("Sub sessions", async () => (parents = object(await readJson(join(old, "arbor", "subtasks.json")))));
		await attempt("The example", async () => {
			recorded = Object.values(object(await readJson(join(storage, "fork", "example-tasks.json"))));
		});
		await attempt("MCP servers", async () => {
			const there = new Set((await mcp.list()).map(({ name }) => name));
			const saved = object(object(await readJson(join(old, "settings", "cline_mcp_settings.json"))).mcpServers);
			for (const [name, entry] of Object.entries(saved)) {
				if (there.has(name)) continue;
				// Also whether it is off, and what it may do without asking. Its keys go into the vault from there.
				await attempt(`MCP server ${name}`, () => mcp.save(name, object(entry), null));
			}
		});
		await attempt("Connectors", async () => {
			const own = text(setting("connectors.folder")).trim().replace(/^~(?=[\\/]|$)/, homedir());
			const from = own ? resolve(own) : join(storage, "fork", "connectors");
			// This one comes with Arbor.
			const filter = (file: string) => file !== join(from, "quick-checks");
			await add(from, join(data, "connectors"), filter);
			await add(join(storage, "fork", "connectors-data"), join(data, "connect", "connectors-data"));
		});
		// It has to be there before the browser is used, and can take a while: beside the sessions.
		const browser = attempt("The browser's sign-ins", () =>
			copyProfile(join(storage, "arbor-browser"), join(data, "extras", "browser", "profile")),
		);
		const chats = await oldSessions(old, storage);
		const keep = (name: string, base64: string) => backend.keepFile(name, base64);
		for (const chat of chats) {
			await attempt(`Session ${chat.id}`, async () => {
				const past = await chat.read(keep, (name) => providers.get(name) ?? null);
				if (!past.messages.length) return;
				past.info.parent ||= text(parents[chat.id]) || null;
				past.info.project = members.get(chat.id) ?? members.get(past.info.parent ?? "") ?? null;
				past.info.recorded = recorded.includes(chat.id);
				await adopt(past);
				sessions++;
			});
		}
		await browser;
		await writeFile(done, JSON.stringify({ at: Date.now(), sessions, problems }, null, "\t"));
	} finally {
		await rm(lock, { force: true });
	}
	const count = (many: number, what: string) => `${many} ${what}${many === 1 ? "" : "s"}`;
	const missing = problems.length ? ` ${count(problems.length, "thing")} could not be moved; ${done} names them.` : "";
	const servers = new Set(providers.values()).size; // One can stand there under two names.
	const moved = [sessions && count(sessions, "session"), servers && count(servers, "provider")].filter(Boolean);
	if (!moved.length && !missing) return "";
	return `Arbor moved ${moved.join(" and ") || "nothing"} over from the version before. The old files are still there.${missing}`;
}

/** What a browser makes again by itself, and the marks of one that runs. */
const LEFT_OUT = /^((Code |GPU|GrShader|Shader|Dawn\w*)?Cache|CacheStorage|lockfile|Singleton\w*|DevToolsActivePort)$/;

/** The old browser pane's sign-ins. All of it or nothing: with half a profile a browser may not start. */
async function copyProfile(from: string, to: string): Promise<void> {
	if (!existsSync(from) || existsSync(to)) return;
	for (const mark of ["lockfile", "SingletonLock"]) {
		// A link that leads nowhere is one too.
		const runs = await lstat(join(from, mark)).catch(() => null);
		if (runs) throw new Error("the old browser is still open; sign in again in the new one");
	}
	const half = `${to}.half`;
	try {
		await rm(half, { recursive: true, force: true });
		await mkdir(dirname(to), { recursive: true });
		await cp(from, half, { recursive: true, filter: (file) => file === from || !LEFT_OUT.test(basename(file)) });
		await rename(half, to);
	} catch (error) {
		await rm(half, { recursive: true, force: true }).catch(() => {});
		throw error;
	}
}

/** Copies a folder, if there is one, into another. What is there already stays. */
async function add(from: string, to: string, filter = (_file: string) => true): Promise<void> {
	if (existsSync(from) && from !== to) await cp(from, to, { recursive: true, force: false, errorOnExist: false, filter });
}

function providerOf(id: string, saved: Record<string, unknown>, known: readonly KnownProvider[]) {
	const find = (name: string) => known.find((one) => one.id === name);
	const url = text(saved.baseUrl);
	const kind = find(NAMES[id] ?? id) ?? (url ? find("custom") : undefined);
	if (!kind) throw new Error("this Arbor doesn't know it");
	// No name: the known one's. A server that only has an address here keeps the name the old Arbor had for it.
	const name = kind.id === (NAMES[id] ?? id) ? "" : id;
	const provider: Provider = { id: id.replace(/[^\w.-]/g, "-"), name, known: kind.id, values: {}, secrets: [] };
	const secrets: Record<string, string> = {};
	// What belongs to one of the big clouds stood in a group of its own.
	const all = { ...object(saved.azure), ...object(saved.aws), ...object(saved.gcp), ...saved };
	for (const { key, secret } of kind.fields) {
		const value = text(all[FIELDS[key] ?? key]);
		if (value) (secret ? secrets : provider.values)[key] = value;
	}
	return { provider, secrets };
}

/** One window moves, the others go on. A lock whose window is gone counts for nothing. */
async function take(lock: string): Promise<boolean> {
	for (const again of [true, false]) {
		try {
			await writeFile(lock, String(process.pid), { flag: "wx" });
			return true;
		} catch {
			if (!again || (await held(lock))) return false;
			await rm(lock, { force: true });
		}
	}
	return false;
}

/** After an hour it isn't: the number of a program that is gone is given to another one. */
async function held(lock: string): Promise<boolean> {
	const age = Date.now() - ((await stat(lock).catch(() => null))?.mtimeMs ?? 0);
	if (age > 3_600_000) return false;
	const owner = Number(await readFile(lock, "utf8").catch(() => ""));
	// Its window has made it and not written into it yet.
	if (!owner) return age < 10_000;
	try {
		process.kill(owner, 0);
		return true;
	} catch {
		return false;
	}
}
