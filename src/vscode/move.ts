/**
 * What the user had in the Arbor before this one comes along, once, at the first start. The old files stay as they are.
 * `moved.json` has what came over, by kind and id: only the rest is tried again at a later start, and what the user has
 * deleted since doesn't come back.
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, parse, resolve } from "node:path";
import { fits, type KnownProvider, type Provider } from "../api";
import { nearby } from "../net";
import type { Arbor } from "../program";
import { besideConnectors, isCopyOf, mendLinks } from "./early";
import { alone, Broken, copyWhole, entries, ifThere, readJson, writeWhole } from "./moving";
import { list, object, oldSessions, text } from "./old";
import { goneFolders, oldRules, oldTasks } from "./rules";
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
	parts: Pick<Arbor, "backend" | "mcp" | "schedules" | "adopt">;
}

/**
 * Something that didn't come over, in the user's words. `stopped`: it did something by itself, and doesn't any more. `atOnce`: the
 * message itself says why.
 */
export interface Rest { what: string; why: string; stopped?: boolean; atOnce?: boolean }
export interface Moved {
	/** "4 sessions", "1 provider". */
	moved: string[];
	/** Those of them that began sessions by themselves: each is off now, and says when it was to run. */
	schedules: Rest[];
	/** Where things are now, in whole sentences. */
	notes: string[];
	/** Tried again at the next start. */
	failed: Rest[];
	/** It stays behind: this Arbor has no place for it, or it is broken. Told once. */
	left: Rest[];
	/** The user doesn't know it yet. */
	news: boolean;
	/** Another window is at it. */
	busy: boolean;
}

/**
 * `from`: the old folder, as it was found at the first try. By now there may be another one. `later`: what 5.0.0 and 5.0.1 didn't
 * bring is done too; who moved with one of them gets it once, and nothing else again. `early`: what they did, until then.
 */
interface Kept {
	from?: string; finished: boolean; later: boolean; did: string[]; early: string[]; failed: Rest[]; left: Rest[];
	pictures: Record<string, string>;
}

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

/** What isn't copied with a connector, and what to do about it; the folder is the new one. */
const BESIDE: [name: RegExp, what: (folder: string) => string][] = [
	[/^\.env(\.(?!example$|sample$|template$).*)?$/, () =>
		"Keys belong in the vault now: ask Arbor to change the connector so that it reads them there."],
	[/^node_modules$/, (folder) => `If it needs its packages, install them again in ${folder}.`],
	[/^\.?venv$/, (folder) => `If it needs its Python environment, make it again in ${folder}.`],
];

const isBeside = (file: string) => BESIDE.some(([known]) => known.test(basename(file))) || existsSync(join(file, "pyvenv.cfg"));

const NOTHING: Moved = { moved: [], schedules: [], notes: [], failed: [], left: [], news: false, busy: false };

export async function moveOver(move: Move): Promise<Moved> {
	const file = join(move.data, "moved.json");
	const read = async (): Promise<Kept> => {
		const kept = object(await readJson(file)) as Partial<Kept>;
		// They didn't know the word.
		const early = (kept.later === undefined ? kept.did : kept.early) ?? [];
		return { finished: false, later: false, did: [], failed: [], left: [], pictures: {}, ...kept, early };
	};
	const { finished, later, from } = await read();
	if ((finished && later) || !(from ?? move.old)) return NOTHING;
	await mkdir(move.data, { recursive: true });
	const moved = await alone(move.data, async () => {
		// Another window may have been at it just now.
		const kept = await read();
		return kept.finished && kept.later ? NOTHING : new Round(move, kept, kept.from ?? move.old!, file).run();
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
	private readonly schedules: Rest[] = [];
	private readonly notes: string[] = [];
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
		await this.save();
		if (!this.kept.finished) await this.moveAll();
		const failed = this.failed.length;
		if (!this.kept.later) await this.moveLater();
		await rm(join(this.move.data, "moved.half"), { recursive: true, force: true }).catch(() => {});
		const later = this.failed.length === failed;
		await this.save({ finished: !failed, later, failed: this.failed, ...(later && { early: [] }) });

		const moved = [...this.count].map(([kind, many]) => `${many} ${kind}${many === 1 ? "" : "s"}`);
		const names = (all: Rest[]) => all.map(({ what }) => what).sort().join("\n");
		const news = moved.length > 0 || this.notes.length > 0 || this.left.length > 0 || names(this.failed) !== names(this.kept.failed);
		return { moved, schedules: this.schedules, notes: this.notes, failed: this.failed, left: this.left, news, busy: false };
	}

	private async moveAll(): Promise<void> {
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
		await this.group("The sessions", () => this.moveSessions());
		await browser;
	}

	private async moveLater(): Promise<void> {
		await this.group("Your own system prompt", () => this.namePrompt());
		await this.group("The old tasks", () => this.nameTasks());
		await this.group("The schedules", () => this.moveSchedules());
		await this.group("The sign-ins of the old browser pane", () => this.lookAtProfile());
		await this.group("The connectors that came before", () => this.lookAtConnectors());
		await this.mendCopies();
	}

	/** `end`: how it ended. Until then the end of the try before counts. */
	private save(end: Partial<Kept> = {}): Promise<void> {
		const left = [...this.kept.left, ...this.left];
		const kept: Kept = { ...this.kept, from: this.from, did: [...this.did], left, ...end };
		return writeWhole(this.file, JSON.stringify(kept, null, "\t"));
	}

	/** What is broken for good stays behind, told once under this key, so that the move comes to its end. The rest is tried again. */
	private fail(what: string, error: unknown, key = `broken ${what}`): void {
		const one = { what, why: error instanceof Error ? error.message : String(error) };
		if (!(error instanceof Broken)) return void this.failed.push(one);
		if (!this.did.has(key)) this.left.push(one);
		this.did.add(key);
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

	/** One thing, unless it came over before. `work` gives false for what isn't worth telling. Says whether it came now. */
	private async once(kind: string, id: string, what: string, work: () => Promise<unknown>): Promise<boolean> {
		const key = `${kind} ${id}`;
		if (this.did.has(key)) return false;
		try {
			const came = (await work()) !== false;
			if (came) this.count.set(kind, (this.count.get(kind) ?? 0) + 1);
			this.did.add(key);
			return came;
		} catch (error) {
			this.fail(what, error, key);
			return false;
		}
	}

	private async moveProviders(): Promise<void> {
		const { backend } = this.move.parts;
		const known = await backend.knownProviders();
		const there = new Map((await backend.providers()).map((one) => [one.id, one.known]));
		const saved = object(await readJson(join(this.old, "settings", "providers.json")));
		for (const [id, entry] of Object.entries(object(saved.providers))) {
			const settings = object(object(entry).settings);
			await this.once("provider", id, `The provider ${id}`, async () => {
				const made = providerOf(id, settings, known);
				if (typeof made === "string") {
					this.left.push({ what: `the provider ${id}`, why: made });
					return false;
				}
				const { provider, secrets } = made;
				if (there.has(provider.id) && there.get(provider.id) !== provider.known) {
					this.left.push({ what: `the provider ${id}`, why: "You have another kind of provider by this name here." });
					return false;
				}
				// Also when it can't be saved now: it will be there later, and its sessions belong to it.
				this.providers.set(id, provider.id);
				if (there.has(provider.id)) return false;
				await backend.saveProvider(provider, secrets);
				if (Object.keys(object(settings.headers)).length) {
					this.left.push({ what: `the headers of the provider ${id}`, why: "This Arbor sends no headers of your own." });
				}
				return true;
			});
		}
		await this.knowProviders();
		const last = text(saved.lastUsedProvider);
		const model = text(object(object(object(saved.providers)[last]).settings).model);
		const provider = this.providers.get(last);
		if (provider && model) await this.setting("models.default", `${provider}/${model}`, "The model for new sessions");
	}

	/** Those that came at an earlier try. The user may have made another one since that has the name of an old one. */
	private async knowProviders(): Promise<void> {
		const { backend } = this.move.parts;
		const known = await backend.knownProviders();
		const there = new Map((await backend.providers()).map((one) => [one.id, one.known]));
		const saved = await readJson(join(this.old, "settings", "providers.json")).catch((error) => {
			if (!(error instanceof Broken)) throw error;
		});
		for (const [id, entry] of Object.entries(object(object(saved).providers))) {
			const made = providerOf(id, object(object(entry).settings), known);
			if (typeof made !== "string" && there.get(made.provider.id) === made.provider.known) this.providers.set(id, made.provider.id);
		}
		// The settings said "openai" where the engine said "openai-compatible".
		for (const [one, other] of [["openai", "openai-compatible"], ["openai-compatible", "openai"]]) {
			if (!this.providers.has(one) && this.providers.has(other)) this.providers.set(one, this.providers.get(other)!);
		}
	}

	private async moveProjects(): Promise<void> {
		const { backend } = this.move.parts;
		const kept = object(await readJson(join(this.old, "arbor", "projects.json")));
		const there = new Set((await backend.projects()).map(({ id }) => id));
		const gone = new Set<string>();
		for (const project of list(kept.projects).map(object)) {
			const [id, name, folder] = [text(project.id), text(project.name), text(project.folder)];
			if (!id || !folder) continue;
			await this.once("project", id, `The project ${name}`, async () => {
				if (there.has(id)) return false;
				await backend.saveProject({ id, name, folder }).catch(async (error) => {
					if ((await isFolder(folder)) || isAway(folder)) throw error;
					throw new Broken(`Its folder ${folder} is gone. Its sessions are here, without a project.`);
				});
				there.add(id);
				return true;
			});
			if (this.did.has(`project ${id}`) && !there.has(id)) gone.add(id);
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
		const file = join(this.old, "settings", "cline_mcp_settings.json");
		for (const [name, entry] of Object.entries(object(object(await readJson(file)).mcpServers))) {
			await this.once("MCP server", name, `The MCP server ${name}`, async () => {
				if (there.has(name.trim())) return false;
				// Also whether it is off, and what it may do without asking. Its keys go into the vault from there.
				await mcp.save(name, object(entry), null, true).catch((error) => {
					throw canBeServer(name, object(entry)) ? error : new Broken(`${error.message} It is still in ${file}.`);
				});
				return true;
			});
		}
	}

	private async moveConnectors(): Promise<void> {
		await this.bring("connector's data", ...this.places["connector's data"], "The data of the connector");
		const [from, to] = this.places.connector;
		let came = false;
		for (const { name } of await entries(from)) {
			// The first comes with Arbor. A folder of the user's own may be a whole repository.
			if (name === "quick-checks" || !existsSync(join(from, name, "connector.json"))) continue;
			const copy = () => this.connector(name, join(from, name), join(to, name));
			came = (await this.once("connector", name, `The connector ${name}`, copy)) || came;
		}
		if (!came) return;
		const only = "Only its folders with a connector.json were copied.";
		this.notes.push(`The connectors are in ${to} now, and ${from} is no longer read. ${only}`);
	}

	private async connector(name: string, from: string, to: string): Promise<boolean> {
		if (existsSync(to)) return false;
		const without = new Set<string>();
		const why = new Set<string>();
		await copyWhole(from, to, join(this.move.data, "moved.half", "one"), (file) => {
			const one = basename(file);
			if (file === from) return true;
			const [, what] = BESIDE.find(([known]) => known.test(one)) ?? (existsSync(join(file, "pyvenv.cfg")) ? BESIDE.at(-1)! : []);
			if (what) without.add(one), why.add(what(to));
			return !what && one !== ".git";
		});
		if (without.size) {
			const what = `${[...without].join(", ")} of the connector ${name}`;
			this.left.push({ what, why: `It is still in ${from}. ${[...why].join(" ")}` });
		}
		return true;
	}

	/** Where what is copied was, and where it is now. */
	private get places(): Record<"skill" | "connector" | "connector's data", [from: string, to: string]> {
		const { data, storage, setting } = this.move;
		const own = text(setting("connectors.folder")).trim().replace(/^~(?=[\\/]|$)/, homedir());
		return {
			skill: [join(this.from, "skills"), join(data, "skills")],
			connector: [own ? resolve(own) : join(storage, "fork", "connectors"), join(data, "connectors")],
			"connector's data": [join(storage, "fork", "connectors-data"), join(data, "connect", "connectors-data")],
		};
	}

	/** They copied everything in the old folder, and never said that it isn't read any more. */
	private async lookAtConnectors(): Promise<void> {
		const [from, to] = this.places.connector;
		const names = this.kept.early.filter((key) => key.startsWith("connector ")).map((key) => key.slice("connector ".length))
			.filter((name) => existsSync(join(from, name)) && existsSync(join(to, name)));
		if (!names.length) return;
		await this.once("early", "connectors", "The connectors that came before", async () => {
			const more = await besideConnectors(names, to, isBeside);
			const words = this.notes.length ? [] : [`The connectors are in ${to} now, and ${from} is no longer read.`];
			if (more.length) words.push(`An earlier start copied this too: ${more.join(", ")}. Delete there what your connectors don't use.`);
			if (more.some((name) => BESIDE[0][0].test(basename(name)))) words.push(BESIDE[0][1](to));
			if (words.length) this.notes.push(words.join(" "));
			return false;
		});
	}

	private async mendCopies(): Promise<void> {
		for (const key of this.kept.early) {
			const [, kind, name] = /^(skill|connector's data|connector) (.+)$/s.exec(key) ?? [];
			if (!kind) continue;
			const [from, to] = this.places[kind as keyof typeof this.places];
			await this.once("early", key, `What is behind the links of the ${kind} ${name}`, async () => {
				const without = (file: string) => kind === "connector" && (basename(file) === ".git" || isBeside(file));
				await mendLinks(join(from, name), join(to, name), join(this.move.data, "moved.half", "one"), without);
				return false;
			});
		}
	}

	private async moveSkills(): Promise<void> {
		const [from, to] = this.places.skill;
		if (resolve(from) !== resolve(to)) await this.bring("skill", from, to, "The skill", "SKILL.md");
	}

	/** Everything in a folder, one by one. What is here already stays. One counts for the user when it has the file `mark`. */
	private async bring(kind: string, from: string, to: string, what: string, mark = ""): Promise<void> {
		for (const { name } of await entries(from)) {
			if (name === ".git") continue;
			await this.once(kind, name, `${what} ${name}`, async () => {
				if (existsSync(join(to, name))) return false;
				await copyWhole(join(from, name), join(to, name), join(this.move.data, "moved.half", "one"));
				return mark !== "" && existsSync(join(to, name, mark));
			});
		}
	}

	private get profiles(): [from: string, to: string] {
		return [join(this.move.storage, "arbor-browser"), join(this.move.data, "extras", "browser", "profile")];
	}

	private hasSignIns = async () => (await ifThere(readdir(this.profiles[0]), [])).some((name) => !CACHES.test(name));

	/** They took it for done without a word when the new pane had been used before. */
	private async lookAtProfile(): Promise<void> {
		const [from, to] = this.profiles;
		if (!this.kept.early.includes("browser profile") || !existsSync(to) || !(await this.hasSignIns()) || (await isCopyOf(from, to))) return;
		await this.once("early", "browser", "The sign-ins of the old browser pane", async () => {
			const why = "If the new pane was used before they could come, it has its own. Sign in again where you need it. "
				+ `The old ones are still in ${from}.`;
			this.left.push({ what: "the sign-ins of the old browser pane", why });
			return false;
		});
	}

	/** The old browser pane's sign-ins. */
	private async profile(): Promise<false> {
		const [from, to] = this.profiles;
		if (!(await this.hasSignIns())) return false;
		const taken = () => {
			if (!existsSync(to)) return false;
			this.left.push({
				what: "the sign-ins of the old browser pane",
				why: `The new pane has been used already and keeps its own. Sign in again where you need it. `
					+ `The old ones are still in ${from}.`,
			});
			return true;
		};
		if (taken()) return false;
		for (const mark of ["lockfile", "SingletonLock"]) {
			// A link that leads nowhere is one too.
			if (await ifThere(lstat(join(from, mark)), null)) {
				throw new Error("The old browser is still open. Close it, or sign in again.");
			}
		}
		const wanted = (file: string) => file === from || !CACHES.test(basename(file));
		await copyWhole(from, to, join(this.move.data, "moved.half", "browser"), wanted).catch((error) => {
			// The pane may be used while this goes on.
			if (!taken()) throw error;
		});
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

	/** It speaks of the tools that the old Arbor had. */
	private async namePrompt(): Promise<void> {
		const file = join(this.old, "settings", "fix-cline-system-prompt.md");
		if (!(await ifThere(readFile(file, "utf8"), "")).trim()) return;
		const why = `It speaks of tools that are gone, so it stayed in ${file}. You can write a new one in the settings, under Rules.`;
		await this.once("prompt", "own", "Your own system prompt", async () => {
			this.left.push({ what: "your own system prompt", why, atOnce: true });
			return false;
		});
	}

	private async nameTasks(): Promise<void> {
		await this.once("tasks", "gone", "The names of the old tasks", async () => {
			this.left.push(...(await oldTasks(this.from)));
			return false;
		});
	}

	/** All of them switched off: the old Arbor may still run beside this one, and would start them too. */
	private async moveSchedules(): Promise<void> {
		const { schedules } = this.move.parts;
		const there = new Map((await schedules.list()).map((one) => [one.id, one]));
		await this.knowProviders();
		const all = await oldSchedules(this.from, join(this.move.data, "moved.half", "schedules"), (why) => {
			if (!this.did.has("schedule cron.db")) this.left.push({ what: "the list of schedules", why });
			this.did.add("schedule cron.db");
		});
		for (const { id: old, name, on, message, when, folder, plan, provider, model, file, lost, stays } of all) {
			const what = `the schedule "${name}"`;
			// 5.0.1 wrote "schedule <id>" down for having named it.
			await this.once("schedule", `itself ${old}`, what, async () => {
				const bad = async (error: Error) => `Its times "${when}" can't be read: ${error.message}`;
				const why = stays || (await schedules.read(when).then(() => "", bad));
				if (why) {
					const all = [why, message && `Its message: "${short(message)}".`, file && `It is still in ${file}.`];
					this.left.push({ what, why: all.filter(Boolean).join(" "), ...(on && { stopped: true }) });
					return false;
				}
				// The same at each try: one that was called off in the middle leaves none twice.
				const id = `old${createHash("sha256").update(old).digest("hex").slice(0, 16)}`;
				const own = this.providers.get(provider);
				const { words } = there.get(id) ?? (await schedules.save({
					id, name, on: false, when, folder, message: { text: message, files: [] },
					...(plan && { mode: "plan" as const }), ...(own && model && { model: { provider: own, model } }),
				}));
				this.schedules.push({ what, why: `${words}. It was ${on ? "on" : "off"}.`, ...(on && { stopped: true }) });
				if (model && !own) lost.push(`It ran on ${provider}/${model}, which isn't set up here. It takes the model for new sessions.`);
				for (const why of lost) this.left.push({ what: `something of the schedule "${name}"`, why });
				return true;
			});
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
			const came = await this.once("session", chat.id, chat.name, async () => {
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
			if (came) await this.save().catch(() => {});
		}
	}

	private async picture(name: string, base64: string, session: string, own: Record<string, string>): Promise<string> {
		const key = `${session} ${createHash("sha256").update(base64).digest("hex")}`;
		const before = own[key] ?? this.kept.pictures[key];
		own[key] = before && existsSync(before) ? before : await this.move.parts.backend.keepFile(name, base64);
		return own[key];
	}
}

/** The first line, or its beginning. */
const short = (message: string) => {
	const line = message.split(/\r?\n/)[0].slice(0, 100).trimEnd();
	return line === message ? line : `${line} …`;
};

const isFolder = async (path: string) => !!(await stat(path).catch(() => null))?.isDirectory();

/** Its disk isn't there now, or may not be: the folder can come back with it. */
const isAway = (path: string) => !existsSync(parse(resolve(path)).root) || /^\/(media|mnt|run\/media|Volumes)\//.test(path);

/** False: it is refused each time, as it has no place, no name that can be one, or would send a key across the internet unhidden. */
function canBeServer(name: string, entry: Record<string, unknown>): boolean {
	const { command, url } = { ...entry, ...object(entry.transport) };
	if (!name.trim() || name.trim().length > 60 || /[\p{Cc}/]/u.test(name.trim())) return false;
	return !!text(command).trim() || /^https:/i.test(text(url)) || (/^http:/i.test(text(url)) && nearby(text(url)));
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
