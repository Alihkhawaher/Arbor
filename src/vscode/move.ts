/**
 * What the user had in the Arbor before this one comes along, once, at the first start. The old files stay as they are.
 * `moved.json` has what came over, by kind and id: only the rest is tried again at a later start, and what the user has
 * deleted since doesn't come back.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fits, type KnownProvider, type Provider } from "../api";
import type { Arbor } from "../program";
import { alone, Broken, copyWhole, entries, ifThere, readJson, writeWhole } from "./moving";
import { list, object, oldSessions, text } from "./old";
import { goneFolders, oldRules } from "./rules";
import { oldSchedules } from "./schedules";

export interface Move {
	/** Arbor's folder. */
	data: string;
	/** The folder above the old Arbor's `data`: Arbor's own or Cline's. It is only read. None: there was no old Arbor. */
	old?: string;
	/** VS Code's folder for the extension, where the old Arbor had its connectors and oldest chats. */
	storage: string;
	/** The old Arbor's settings in VS Code, as the user set them. */
	setting(key: string): unknown;
	/** The folders in which the old Arbor may have had its folder `Cline`. */
	documents(): Promise<string[]>;
	parts: Pick<Arbor, "backend" | "mcp" | "adopt">;
}

/** Something that didn't come over, in the user's words. `stopped`: it did something by itself, and doesn't any more. */
export interface Rest { what: string; why: string; stopped?: boolean }
export interface Moved {
	/** "4 sessions", "1 provider". */
	moved: string[];
	/** Tried again at the next start. */
	failed: Rest[];
	/** It stays behind, as this Arbor has no place for it or another form. Told once. */
	left: Rest[];
	/** The user doesn't know it yet. */
	news: boolean;
	/** Another window is at it. */
	busy: boolean;
}

/** `from`: the old folder, as it was found at the first try. By now there may be another one. */
interface Kept { from?: string; finished: boolean; did: string[]; failed: Rest[]; left: Rest[]; pictures: Record<string, string> }

/** Providers that have another name now. One that isn't known here is moved as a server of the user's own, if it has an address. */
const NAMES: Record<string, string> = {
	"openai-compatible": "custom", openai: "custom", "openai-native": "openai", "vercel-ai-gateway": "vercel",
};
/** Fields of a provider that have another name now. */
const FIELDS: Record<string, string> = { key: "apiKey", url: "baseUrl", project: "projectId", token: "sessionToken" };
/** The old Arbor's settings in VS Code, and what they are called here, */
const SETTINGS: [old: string, now: string][] = [
	["memory.enabled", "memory.on"], ["connectors.timeoutSeconds", "connectors.time"], ["media.baseUrl", "media.server"],
	["media.outputFolder", "media.folder"], ["media.ffmpegPath", "media.ffmpeg"],
];
/** and those that aren't there any more. One that says what was so anyway is not worth a word. */
const GONE: [old: string, what: string, usual?: unknown][] = [
	["connectors.enabled", "whether connectors are on", true], ["media.model", "the model that reads sound"],
	["media.soundApi", "how sound is sent", "transcriptions"],
	["media.autoModels", "whether media models are found by themselves", true],
	["media.imageModel", "the model for pictures"], ["media.imageEditModel", "the model that changes pictures"],
	["media.speechModel", "the model for speech"], ["media.speechVoice", "the voice for speech"],
	["media.transcriptionModel", "the model for transcripts"], ["media.videoModel", "the model for videos"],
];
/** What a browser makes again by itself, and the marks of one that runs. */
const CACHES = /^((Code |GPU|GrShader|Shader|Dawn\w*)?Cache|CacheStorage|lockfile|Singleton\w*|DevToolsActivePort)$/;

const NOTHING: Moved = { moved: [], failed: [], left: [], news: false, busy: false };

export async function moveOver(move: Move): Promise<Moved> {
	const file = join(move.data, "moved.json");
	const read = async (): Promise<Kept> => {
		const kept = object(await readJson(file)) as Partial<Kept>;
		return { finished: false, did: [], failed: [], left: [], pictures: {}, ...kept };
	};
	const { finished, from } = await read();
	if (finished || !(from ?? move.old)) return NOTHING;
	await mkdir(move.data, { recursive: true });
	const moved = await alone(move.data, async () => {
		// Another window may have been at it just now.
		const kept = await read();
		return kept.finished ? NOTHING : new Round(move, kept, kept.from ?? move.old!, file).run();
	});
	return moved ?? { ...NOTHING, busy: true };
}

/** One try. */
class Round {
	private readonly old: string;
	private readonly did: Set<string>;
	private readonly count = new Map<string, number>();
	private readonly failed: Rest[] = [];
	private readonly left: Rest[] = [];
	/** What a session belongs to couldn't be read: moved now, it would be without it for good. */
	private wait = false;
	/** From an old name of a provider to the provider here. */
	private readonly providers = new Map<string, string>();
	private readonly members = new Map<string, string>();

	constructor(
		private readonly move: Move, private readonly kept: Kept, private readonly from: string, private readonly file: string,
	) {
		this.old = join(from, "data");
		this.did = new Set(kept.did);
	}

	async run(): Promise<Moved> {
		// Where this can't be written nothing is begun, as nobody would know of it later.
		await this.save(false);
		// It has to be there before the browser is used, and can take a while: beside the others.
		const browser = this.once("browser", "profile", "The sign-ins of the browser pane", () => this.profile());
		await this.group("The providers", () => this.moveProviders(), true);
		await this.group("The projects", () => this.moveProjects(), true);
		await this.group("The settings", () => this.moveSettings());
		await this.group("Your rules for every project", () => this.moveRules());
		await this.group("The skills", () => this.moveSkills());
		await this.group("The MCP servers", () => this.moveServers());
		await this.group("The connectors", () => this.moveConnectors());
		await this.group("The timers", () => this.nameTimers());
		await this.group("The schedules", () => this.nameSchedules());
		await this.group("The sessions", () => this.moveSessions());
		await browser;
		await rm(join(this.move.data, "moved.half"), { recursive: true, force: true }).catch(() => {});
		await this.save(true);

		const moved = [...this.count].map(([kind, many]) => `${many} ${kind}${many === 1 ? "" : "s"}`);
		const names = (all: Rest[]) => all.map(({ what }) => what).sort().join("\n");
		const news = moved.length > 0 || this.left.length > 0 || names(this.failed) !== names(this.kept.failed);
		return { moved, failed: this.failed, left: this.left, news, busy: false };
	}

	private save(end: boolean): Promise<void> {
		const { pictures, left } = this.kept;
		return writeWhole(this.file, {
			from: this.from, finished: end && !this.failed.length, did: [...this.did], failed: end ? this.failed : this.kept.failed,
			left: [...left, ...this.left], pictures,
		} satisfies Kept);
	}

	private fail(what: string, error: unknown): void {
		this.failed.push({ what, why: error instanceof Error ? error.message : String(error) });
	}

	/** Several things: what goes wrong with one of them is caught there, and here what goes wrong with their list. */
	private async group(what: string, work: () => Promise<void>, sessionsNeedIt = false): Promise<void> {
		try {
			await work();
		} catch (error) {
			this.fail(what, error);
			this.wait ||= sessionsNeedIt && !(error instanceof Broken);
		}
	}

	/** One thing, unless it came over before. `work` gives false for what isn't worth telling. */
	private async once(kind: string, id: string, what: string, work: () => Promise<unknown>): Promise<void> {
		const key = `${kind} ${id}`;
		if (this.did.has(key)) return;
		try {
			if ((await work()) !== false) this.count.set(kind, (this.count.get(kind) ?? 0) + 1);
			this.did.add(key);
		} catch (error) {
			this.fail(what, error);
		}
	}

	private async moveProviders(): Promise<void> {
		const { backend } = this.move.parts;
		const known = await backend.knownProviders();
		const there = new Set((await backend.providers()).map(({ id }) => id));
		const saved = object(await readJson(join(this.old, "settings", "providers.json")));
		for (const [id, entry] of Object.entries(object(saved.providers))) {
			const settings = object(object(entry).settings);
			const again = this.did.has(`provider ${id}`);
			await this.once("provider", id, `The provider ${id}`, async () => {
				const made = providerOf(id, settings, known);
				if (typeof made === "string") {
					this.left.push({ what: `the provider ${id}`, why: made });
					return false;
				}
				const { provider, secrets } = made;
				// Also when it can't be saved now: it will be there later, and its sessions belong to it.
				this.providers.set(id, provider.id);
				if (there.has(provider.id)) return false;
				await backend.saveProvider(provider, secrets);
				if (Object.keys(object(settings.headers)).length) {
					this.left.push({ what: `the headers of the provider ${id}`, why: "This Arbor sends no headers of your own." });
				}
				return true;
			});
			if (again && there.has(idOf(id))) this.providers.set(id, idOf(id));
		}
		// The settings said "openai" where the engine said "openai-compatible".
		for (const [one, other] of [["openai", "openai-compatible"], ["openai-compatible", "openai"]]) {
			if (!this.providers.has(one) && this.providers.has(other)) this.providers.set(one, this.providers.get(other)!);
		}
		const last = text(saved.lastUsedProvider);
		const model = text(object(object(object(saved.providers)[last]).settings).model);
		const provider = this.providers.get(last);
		if (provider && model) await this.setting("models.default", `${provider}/${model}`, "The model for new sessions");
	}

	private async moveProjects(): Promise<void> {
		const { backend } = this.move.parts;
		const kept = object(await readJson(join(this.old, "arbor", "projects.json")));
		const there = new Set((await backend.projects()).map(({ id }) => id));
		const gone = new Set<string>();
		for (const project of list(kept.projects).map(object)) {
			const [id, name, folder] = [text(project.id), text(project.name), text(project.folder)];
			if (!id || !folder) continue;
			if (this.did.has(`project ${id}`) && !there.has(id)) gone.add(id);
			await this.once("project", id, `The project ${name}`, async () => {
				if (there.has(id)) return false;
				await backend.saveProject({ id, name, folder });
				return true;
			});
		}
		// A project that can't be made now, as its disk is away, finds its sessions when it can.
		for (const [session, id] of Object.entries(object(kept.members))) {
			if (text(id) && !gone.has(text(id))) this.members.set(session, text(id));
		}
	}

	private async setting(key: string, value: unknown, what: string): Promise<void> {
		await this.once("setting", key, what, async () => {
			const { table, values } = await this.move.parts.backend.settings();
			const known = table.find((one) => one.key === key);
			// It comes with a part of Arbor that could not be opened this time.
			if (!known) throw new Error("Its part of Arbor isn't there.");
			const why = `It was ${JSON.stringify(value)}, which doesn't fit any more.`;
			if (!fits(known, value)) this.left.push({ what, why });
			// What the user has set here already counts.
			else if (values[key] === known.default) await this.move.parts.backend.set(key, value);
			return false;
		});
	}

	private async moveSettings(): Promise<void> {
		for (const [before, now] of SETTINGS) {
			const value = this.move.setting(before);
			if (value !== undefined) await this.setting(now, value, `The setting ${before}`);
		}
		for (const [before, what, usual] of GONE) {
			if (this.move.setting(before) !== usual) await this.leave(before, what, (value) => `It was ${JSON.stringify(value)}.`);
		}
		await this.leave("media.apiKeyVariable", "the media server's key", (value) =>
			`It is in the environment variable ${value}. Put it into the vault as media/key.`,
		);
	}

	/** The rules for every project were files. Here they are one text. */
	private async moveRules(): Promise<void> {
		const { documents, parts: { backend } } = this.move;
		if (this.did.has("rules own") && this.did.has("rules gone")) return;
		const folders = await documents();
		await this.once("rules", "own", "The rules for every project", async () => {
			const { rules, from, left } = await oldRules(folders, this.from);
			if (rules.length) {
				const { table, values } = await backend.settings();
				if (!table.some(({ key }) => key === "rules.own")) throw new Error("Their part of Arbor isn't there.");
				if (values["rules.own"]) {
					const why = `You have new ones here. The old files are in ${from.join(" and ")}.`;
					left.push({ what: "the old rules for every project", why });
				} else {
					await backend.set("rules.own", rules.join("\n\n"));
					this.count.set("rule", rules.length);
				}
			}
			this.left.push(...left);
			return false;
		});
		await this.once("rules", "gone", "The names of the workflows and hooks", async () => {
			this.left.push(...(await goneFolders(folders, this.from)));
			return false;
		});
	}

	private async leave(key: string, what: string, why: (value: unknown) => string): Promise<void> {
		const value = this.move.setting(key);
		if (value === undefined || value === "") return;
		await this.once("setting", key, what, async () => (this.left.push({ what, why: why(value) }), false));
	}

	private async moveServers(): Promise<void> {
		const { mcp } = this.move.parts;
		const there = new Set((await mcp.list()).map(({ name }) => name));
		const saved = object(object(await readJson(join(this.old, "settings", "cline_mcp_settings.json"))).mcpServers);
		for (const [name, entry] of Object.entries(saved)) {
			await this.once("MCP server", name, `The MCP server ${name}`, async () => {
				if (there.has(name)) return false;
				// Also whether it is off, and what it may do without asking. Its keys go into the vault from there.
				await mcp.save(name, object(entry), null);
				return true;
			});
		}
	}

	private async moveConnectors(): Promise<void> {
		const { data, storage, setting } = this.move;
		const own = text(setting("connectors.folder")).trim().replace(/^~(?=[\\/]|$)/, homedir());
		const kept = join(storage, "fork", "connectors-data");
		await this.bring("connector's data", kept, join(data, "connect", "connectors-data"), "The data of the connector");
		const from = own ? resolve(own) : join(storage, "fork", "connectors");
		await this.bring("connector", from, join(data, "connectors"), "The connector", "connector.json");
	}

	private async moveSkills(): Promise<void> {
		const [from, to] = [join(this.from, "skills"), join(this.move.data, "skills")];
		if (resolve(from) !== resolve(to)) await this.bring("skill", from, to, "The skill", "SKILL.md");
	}

	/** Everything in a folder, one by one. What is here already stays. One counts for the user when it has the file `mark`. */
	private async bring(kind: string, from: string, to: string, what: string, mark = ""): Promise<void> {
		for (const { name } of await entries(from)) {
			// The first comes with Arbor; a folder of the user's own may be a git repository.
			if ((kind === "connector" && name === "quick-checks") || name === ".git") continue;
			await this.once(kind, name, `${what} ${name}`, async () => {
				if (existsSync(join(to, name))) return false;
				await copyWhole(join(from, name), join(to, name), join(this.move.data, "moved.half", "one"));
				return mark !== "" && existsSync(join(to, name, mark));
			});
		}
	}

	/** The old browser pane's sign-ins. */
	private async profile(): Promise<false> {
		const [from, to] = [join(this.move.storage, "arbor-browser"), join(this.move.data, "extras", "browser", "profile")];
		if (!(await ifThere(lstat(from), null)) || existsSync(to)) return false;
		for (const mark of ["lockfile", "SingletonLock"]) {
			// A link that leads nowhere is one too.
			if (await ifThere(lstat(join(from, mark)), null)) {
				throw new Error("The old browser is still open. Close it, or sign in again.");
			}
		}
		const wanted = (file: string) => file === from || !CACHES.test(basename(file));
		await copyWhole(from, to, join(this.move.data, "moved.half", "browser"), wanted);
		return false;
	}

	private async nameTimers(): Promise<void> {
		for (const timer of list(await readJson(join(this.move.storage, "fork", "continue-timers.json"))).map(object)) {
			const at = typeof timer.dueMs === "number" ? new Date(timer.dueMs).toLocaleString() : "an unknown time";
			await this.once("timer", text(timer.id) || at, "a timer", async () => {
				this.left.push({ what: `the timer for ${at}`, why: `It was to go on with: ${text(timer.note) || "its session"}` });
				return false;
			});
		}
	}

	private async nameSchedules(): Promise<void> {
		const half = join(this.move.data, "moved.half", "schedules");
		for (const { id, rest } of await oldSchedules(this.from, half, (error) => this.fail("The schedules", error))) {
			await this.once("schedule", id, rest.what, async () => (this.left.push(rest), false));
		}
	}

	private async moveSessions(): Promise<void> {
		const { storage, parts } = this.move;
		const known = async (what: string, file: string) => {
			let found: Record<string, unknown> = {};
			await this.group(what, async () => void (found = object(await readJson(file))), true);
			return found;
		};
		const parents = await known("Which session is under which", join(this.old, "arbor", "subtasks.json"));
		const recorded = Object.values(await known("The example", join(storage, "fork", "example-tasks.json")));
		if (this.wait) throw new Error("They wait until the lists they belong to can be read.");
		for (const chat of await oldSessions(this.old, storage, (what, error) => this.fail(what, error))) {
			await this.once("session", chat.id, chat.name, async () => {
				const pictures: Record<string, string> = {};
				const lost: string[] = [];
				try {
					const past = await chat.read({
						keep: (name, base64) => this.picture(name, base64, chat.id, pictures),
						provider: (name) => this.providers.get(name) ?? null,
						left: (why) => lost.push(why),
					});
					if (!past) return false;
					past.info.parent ||= text(parents[chat.id]) || null;
					past.info.project = this.members.get(chat.id) ?? this.members.get(past.info.parent ?? "") ?? null;
					past.info.recorded = recorded.includes(chat.id);
					await parts.adopt(past);
				} catch (error) {
					// The next try finds them.
					Object.assign(this.kept.pictures, pictures);
					throw error;
				}
				for (const key of Object.keys(pictures)) delete this.kept.pictures[key];
				for (const why of lost) this.left.push({ what: `the name and folder of ${chat.name}`, why });
				return true;
			});
			// Should this end here, nothing that was moved is moved again.
			await this.save(false).catch(() => {});
		}
	}

	private async picture(name: string, base64: string, session: string, own: Record<string, string>): Promise<string> {
		const key = `${session} ${createHash("sha256").update(base64).digest("hex")}`;
		const before = own[key] ?? this.kept.pictures[key];
		own[key] = before && existsSync(before) ? before : await this.move.parts.backend.keepFile(name, base64);
		return own[key];
	}
}

const idOf = (id: string) => id.replace(/[^\w.-]/g, "-");

/** Or why it can't be one here, also later. */
function providerOf(id: string, saved: Record<string, unknown>, known: readonly KnownProvider[]) {
	const find = (name: string) => known.find((one) => one.id === name);
	const kind = find(NAMES[id] ?? id) ?? (text(saved.baseUrl) ? find("custom") : undefined);
	if (!kind) return "This Arbor doesn't know it, and it has no address.";
	// No name: the known one's. A server that only has an address here keeps the name the old Arbor had for it.
	const name = kind.id === (NAMES[id] ?? id) ? "" : id;
	const provider: Provider = { id: idOf(id), name, known: kind.id, values: {}, secrets: [] };
	const secrets: Record<string, string> = {};
	// What belongs to one of the big clouds stood in a group of its own.
	const all = { ...object(saved.azure), ...object(saved.aws), ...object(saved.gcp), ...saved };
	for (const { key, label, secret, required, default: usual } of kind.fields) {
		// The old Arbor didn't write down what was as usual, such as a known provider's address.
		const value = text(all[FIELDS[key] ?? key]).trim() || (secret ? "" : usual);
		if (value) (secret ? secrets : provider.values)[key] = value;
		else if (required) return `"${label}" is missing.`;
	}
	return { provider, secrets };
}
