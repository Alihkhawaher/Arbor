/** The commands after a slash. What has a page of its own is there: `/web` opens it on the running program. */

import type { ModelRef, Place, Provider, Setting, SettingValue, Thinking } from "../api";
import type { ChatScreen } from "./chat";
import { type Core, modelNamed, rests } from "./follow";
import { count } from "./items";
import { sessionChoices } from "./lists";
import { type Choice, choose, enter, type Terminal } from "./terminal";
import { cut, honest, oneLine } from "./text";

interface Command { about: string; run(chat: ChatScreen, words: string): Promise<unknown> }

/** The session a command is for. */
function session(chat: ChatScreen): string {
	if (!chat.following) throw new Error("There is no session yet: it begins with your first message.");
	return chat.following.id;
}

const COMMANDS: Record<string, Command> = {
	help: {
		about: "what there is",
		run: async (chat) => chat.say([
			...Object.entries(COMMANDS).map(([name, { about }]) => `/${name.padEnd(10)} ${about}`), "",
			"Enter sends; Ctrl+J, Alt+Enter or \\ at the end of a line is a new line. @ and Tab: a file. Shift+Tab: Plan or Act.",
			"Esc stops. While it works, a message waits for the next step; the arrow up takes it back.",
		].join("\n")),
	},
	plan: { about: "only looks and plans", run: (chat) => chat.mode("plan") },
	act: { about: "does it; a finished plan is carried out", run: (chat) => chat.mode("act") },
	model: { about: "another model for this session", run: chooseModel },
	thinking: {
		about: "how much the model thinks",
		async run(chat, words) {
			const now = chat.info?.model ?? chat.draft.model;
			const models = now ? await chat.program.backend.models(now.provider, false) : [];
			const levels: Thinking[] = ["default", ...(models.find(({ id }) => id === now?.model)?.thinking ?? ["off", "low", "medium", "high", "max"] as Thinking[])];
			const level = levels.find((one) => one === words) ?? await choose(chat.terminal, "Thinking", levels.map((value) => ({ label: value, value })));
			if (level) await chat.change({ thinking: level });
		},
	},
	bypass: {
		about: "doesn't ask any more; what can't be taken back still asks",
		run: (chat) => chat.change({ asking: "bypass" }).then(() => chat.say("Bypass, for this session, also after a restart. /auto asks again.")),
	},
	secure: {
		about: "only the project folder; no vault, no connectors, no local network. /secure search off, /secure browser off: less of the web",
		async run(chat, words) {
			const found = /^(?:(search|browser) (on|off))?$/.exec(words.trim());
			if (!found) return chat.say("It is: /secure, /secure search on or off, /secure browser on or off");
			await chat.change({ asking: "secure", ...(found[1] && { [found[1] === "search" ? "web" : "browser"]: found[2] === "on" }) });
		},
	},
	auto: {
		about: "asks before what changes something, commands too",
		run: (chat) => chat.change({ asking: "auto", ...(chat.info?.commands && { commands: false }) }),
	},
	new: {
		about: "a new session in this folder",
		async run(chat) {
			const { folder } = chat;
			const was = chat.info ?? chat.draft;
			chat.leaveSession();
			// Bypass was for the session before, never for one that is only begun after it. Secure stays until the user ends it.
			chat.draft = { ...chat.draft, folder, asking: was.asking === "secure" ? "secure" : "auto", web: was.web, browser: was.browser };
			chat.say("A new session: what is to be done?");
		},
	},
	sessions: {
		about: "goes on with another session",
		async run(chat) {
			const all = (await chat.program.backend.sessions()).filter(({ recorded }) => !recorded);
			const id = await choose(chat.terminal, "Sessions", sessionChoices(all, Date.now()));
			if (id) await chat.go(id);
		},
	},
	tasks: {
		about: "tasks that come with Arbor",
		async run(chat) {
			const templates = await chat.program.backend.templates();
			const id = await choose(chat.terminal, "Tasks", templates.map((one) => ({ label: one.title, about: one.about, value: one.id })));
			if (id) await chat.go((await chat.program.backend.useTemplate(id, false)).id);
		},
	},
	rename: {
		about: "another name for this session",
		async run(chat, words) {
			const id = session(chat);
			const title = words || await enter(chat.terminal, "Its name", { text: chat.info?.title });
			if (title) await chat.program.backend.change(id, { title });
		},
	},
	show: {
		about: "the last step whole; /show 3: the third from the end",
		async run(chat, words) {
			const steps = (chat.following?.chat.items ?? []).filter((item) => item.type === "tool");
			await chat.show({ session: chat.following?.id ?? "", item: (steps.at(-(Number(words) || 1)) ?? null) as Parameters<ChatScreen["show"]>[0]["item"] });
		},
	},
	changes: {
		about: "the files this session has changed",
		async run(chat) {
			const changes = await chat.program.workspace.changes(session(chat));
			const lines = changes.map(({ path, state, added, removed }) => `${state === "new" ? "new " : state === "gone" ? "gone" : "    "} +${added} −${removed}  ${oneLine(path)}`);
			chat.say(lines.join("\n") || "It has changed no file.");
		},
	},
	undo: {
		about: "back to before one of your messages",
		async run(chat) {
			const id = session(chat);
			if (!rests(chat.info)) throw new Error("Stop it first, with Esc.");
			const own = chat.following!.chat.items.filter((item) => item.type === "message").filter(({ from }) => from.by === "user").reverse();
			const item = await choose(chat.terminal, "Back to before", own.map((one) => ({ label: oneLine(one.text).slice(0, 100), value: one })));
			const what = item && await choose(chat.terminal, "What goes back?", [
				{ label: "Files and chat", value: { files: true, chat: true } },
				{ label: "The files only", value: { files: true, chat: false } },
				{ label: "The chat only", value: { files: false, chat: true } },
			]);
			if (!item || !what) return;
			await chat.program.backend.restore(id, item.id, what);
			if (what.chat && !chat.box.text) chat.box.set(item.text);
			chat.say("/redo takes this back, once.");
		},
	},
	redo: { about: "takes the last /undo back", run: (chat) => chat.program.backend.undoRestore(session(chat)) },
	compact: { about: "makes the conversation shorter for the model", run: (chat) => chat.program.backend.compact(session(chat)) },
	context: {
		about: "what fills the model's window",
		async run(chat) {
			const { window, compactAt, parts } = await chat.program.backend.context(session(chat));
			const all = Object.values(parts).reduce((sum, part) => sum + part, 0);
			const lines = Object.entries(parts).filter(([, tokens]) => tokens).map(([name, tokens]) => `${count(tokens).padStart(7)}  ${name}`);
			chat.say([...lines, `${count(all).padStart(7)}  in all${window ? `, of ${count(window)}` : ""}${compactAt ? `; made shorter at ${count(compactAt)}` : ""}`].join("\n"));
		},
	},
	jobs: {
		about: "stops a command or a timer beside it, or allows a timer that waits for your yes",
		async run(chat) {
			const id = session(chat);
			const jobs = chat.info?.jobs ?? [];
			if (!jobs.length) return chat.say("Nothing runs beside it.");
			const isWaiting = jobs.some(({ waits }) => waits);
			const job = await choose(chat.terminal, isWaiting ? "Which?" : "Stop which?", jobs.map((one) => ({ label: one.title, about: one.waits ? "waits for your yes" : one.log ?? "", value: one })));
			if (!job?.waits) return job && chat.program.backend.stopJob(id, job.id);
			const { why, whole } = job.waits;
			chat.say(`${honest(why)}\n\n${honest(whole)}`);
			// Enter alone allows nothing.
			const does = await choose(chat.terminal, "Allow what stands above?", [{ label: "Leave it as it is", value: "" }, { label: "Allow it", value: "allow" }, { label: "Take it away", value: "stop" }]);
			if (does === "allow") await chat.program.backend.allowJob(id, job.id, whole);
			if (does === "stop") await chat.program.backend.stopJob(id, job.id);
		},
	},
	private: {
		about: "looks for private things in this folder's repository, with its history",
		async run(chat) {
			const { privacy } = chat.program;
			chat.say("Looking through it…");
			const { found, more, remotes } = await privacy.look(chat.folder);
			if (!found.length) return chat.say("Nothing private was found.");
			chat.say([...found.map(({ place, what }) => `${oneLine(place)}  ${oneLine(what)}`), ...(more ? [`and ${more} more`] : [])].join("\n"));
			const marks = [...new Set(found.map(({ mark }) => mark))];
			// Enter alone changes nothing.
			const does = await choose(chat.terminal, "What with it?", [
				{ label: "Leave it as it is", value: "" },
				{ label: "All of it is fine", about: "never asked about again", value: "fine" },
				{ label: "Take it out here", about: "of the files and the commits; the old ones stay on this computer", value: "here" },
				...(remotes.length ? [{ label: `Take it out here and on ${remotes.join(", ")}`, about: "the new commits replace the old: whoever has a copy must fetch a new one", value: "there" }] : []),
			]);
			if (does === "fine") await privacy.fine(marks);
			else if (does) chat.say(await privacy.takeOut(chat.folder, marks, does === "there"));
		},
	},
	provider: { about: "sets up a provider of models", run: (chat) => setUp(chat) },
	settings: { about: "changes a setting", run: (chat, words) => changeSetting(chat.program, chat.terminal, words, (text) => chat.say(text)) },
	web: {
		about: "this session as a page in the browser; /web settings, vault, memory, connectors, schedules, sessions",
		run(chat, words) {
			const pages: Record<string, Place> = {
				settings: { page: "settings", at: "" }, vault: { page: "vault" }, memory: { page: "memory" }, connectors: { page: "connectors" },
				schedules: { page: "schedules" }, sessions: { page: "sessions" },
			};
			return chat.web(pages[words] ?? { page: "chat", session: chat.following?.id ?? null });
		},
	},
	quit: { about: "leaves Arbor", run: async (chat) => chat.end() },
};

/** What a typed text does; null: it is a message. A skill's name goes to the engine as it was written. */
export async function commandOf(chat: ChatScreen, text: string): Promise<(() => Promise<unknown>) | null> {
	const [, name, words] = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text) ?? [];
	if (!name) return null;
	const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : name === "exit" ? COMMANDS.quit : null;
	if (command) return () => command.run(chat, (words ?? "").trim());
	const skills = await chat.program.workspace.skills(chat.folder).catch(() => []);
	if (skills.some((skill) => skill.name === name)) return null;
	return () => Promise.reject(new Error(`There is no /${name}. /help shows what there is.`));
}

export async function completions(chat: ChatScreen, begun: string): Promise<Choice<string>[]> {
	const skills = await chat.program.workspace.skills(chat.folder).catch(() => []);
	return [...Object.entries(COMMANDS).map(([name, { about }]) => ({ name, about })), ...skills]
		.filter(({ name }) => name.startsWith(begun))
		.map(({ name, about }) => ({ label: `/${name}`, about, value: name }));
}

async function chooseModel(chat: ChatScreen, words = ""): Promise<void> {
	const model = words ? await modelNamed(chat.program, words) : await pickModel(chat);
	if (model) await chat.change({ model });
}

async function pickModel(chat: ChatScreen, only?: Provider): Promise<ModelRef | null> {
	const { backend } = chat.program;
	const providers = only ? [only] : await backend.providers();
	if (!providers.length) throw new Error("No provider is set up yet: /provider does it.");
	const lists = await Promise.all(providers.map(async (provider) => {
		try {
			return (await backend.models(provider.id, !!only)).map((model): Choice<ModelRef> => ({
				label: model.name, value: { provider: provider.id, model: model.id },
				about: [provider.name, model.context ? `${count(model.context)} tokens` : "", model.name === model.id ? "" : model.id].filter(Boolean).join(" · "),
			}));
		} catch (error) {
			chat.fail(new Error(`${provider.name}: ${(error as Error).message}`));
			return [];
		}
	}));
	return lists.flat().length ? choose(chat.terminal, "Models", lists.flat()) : null;
}

/** Sets up a provider and takes one of its models for this session. */
async function setUp(chat: ChatScreen): Promise<void> {
	const provider = await addProvider(chat.program, chat.terminal, (text) => chat.say(text));
	const model = provider && await pickModel(chat, provider);
	if (model) await chat.change({ model });
}

export async function addProvider({ backend }: Core, terminal: Terminal, say: (text: string) => void): Promise<Provider | null> {
	const all = await backend.knownProviders(true);
	const listed = all.filter(({ id }) => !all.some(({ plan }) => plan === id));
	let known = await choose(terminal, "Providers", listed.map((one) => ({ label: one.name, about: one.about, value: one })));
	const plan = all.find(({ id }) => id === known?.plan);
	if (known && plan) known = await choose(terminal, known.name, [{ label: "With a key", value: known }, { label: plan.name, about: plan.about, value: plan }]);
	if (!known) return null;
	if (known.keyPage) say(`${known.name}: a key is made at ${known.keyPage}`);
	const values: Record<string, string> = {};
	const secrets: Record<string, string> = {};
	for (const field of known.fields) {
		const title = `${field.label}${field.required ? "" : " (may stay empty)"}`;
		let value: string | null;
		do {
			value = field.choices.length ? await choose(terminal, title, field.choices.map((one) => ({ label: one, value: one })))
				: await enter(terminal, title, { help: oneLine(field.help) || undefined, secret: field.secret, text: field.secret ? "" : field.default });
			if (value === null) return null;
		} while (field.required && !value);
		if (value) (field.secret ? secrets : values)[field.key] = value;
	}
	const provider = await backend.saveProvider({ id: "", name: known.name, known: known.id, values, secrets: [] }, secrets);
	say(`${provider.name} is set up.`);
	return provider;
}

/** In a list, or after a change: its first line. A long text of Arbor's own is only named. */
function brief({ kind, default: usual }: Setting, shown: string): string {
	if (kind.type === "text" && kind.lines && shown && shown.trim() === String(usual).trim()) return "Arbor's own text";
	const [first, ...more] = shown.trim().split("\n");
	const [[, begin] = ["", ""]] = cut([["", oneLine(first)]], 60);
	return more.length && !begin.endsWith("…") ? `${begin} …` : begin;
}

async function changeSetting({ backend }: Core, terminal: Terminal, words: string, say: (text: string) => void): Promise<void> {
	const { table, values } = await backend.settings();
	const shown = (value: SettingValue) => (typeof value === "boolean" ? (value ? "on" : "off") : Array.isArray(value) ? value.join(", ") : `${value}`);
	const setting = table.find(({ key }) => key === words)
		?? await choose(terminal, "Settings", table.map((one) => ({ label: `${one.page}: ${one.label}`, about: `${brief(one, shown(values[one.key] ?? one.default))} · ${one.help}`, value: one })));
	if (!setting) return;
	const { kind } = setting;
	const now = shown(values[setting.key] ?? setting.default);
	const choices = kind.type === "switch" ? [{ label: "on", value: "on" }, { label: "off", value: "off" }] : kind.type === "choice" ? kind.choices : null;
	const typed = choices ? await choose(terminal, `${setting.label} (${now})`, choices)
		: await enter(terminal, setting.label, { text: now, help: kind.type === "list" ? "with commas between" : kind.type === "number" ? `${kind.min} to ${kind.max} ${kind.unit}` : undefined });
	if (typed === null) return;
	const value = kind.type === "switch" ? typed === "on" : kind.type === "number" ? Number(typed) : kind.type === "list" ? typed.split(",").map((part) => part.trim()).filter(Boolean) : typed;
	await backend.set(setting.key, value);
	say(`${setting.label}: ${brief(setting, shown(value))}`);
}
