/** What pages may ask of the engine (`Backend`), and chats that come from elsewhere. */

import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
	type Backend, fits, type Item, type PastSession, type SessionChange, type SessionInfo, type Stayed, type ToolItem,
} from "../api";
import { chatFile } from "./chatfile";
import { contextUse } from "./compact";
import { newId, reason } from "./disk";
import { type Core, isFolder } from "./engine";
import { type Entry, findMessage, Log, type MessageEntry, readItem, undone } from "./log";
import { dayOf, titleOf } from "./prompt";
import type { Kept } from "./store";
import { COMMANDS } from "./talk";
import { templates, useTemplate } from "./templates";

const SWITCHED = "The user has read your plan and agrees to it: carry it out now.";

const bare = (text: unknown) => String(text).replace(/\r\n?/g, "\n").trim();

export function makeBackend(core: Core): Backend {
	const { store, servers } = core;

	/** Works on the files or the chat of a session that rests; what comes meanwhile waits. */
	async function whileAtRest<T>(id: string, work: () => Promise<T>): Promise<T> {
		const talk = core.talk(id);
		if (talk.turn || talk.held) throw new Error("The session is working. Stop it first.");
		const folder = store.folder(id);
		if (!store.programs.claim(folder)) throw new Error("This session works in another window of Arbor right now.");
		talk.held = true;
		try {
			return await work();
		} finally {
			talk.held = false;
			store.programs.release(folder);
			if (talk.isDue) core.begin(talk);
		}
	}

	/** Names the files that a restore left as they are. */
	const left = (stayed: Stayed[]): string[] =>
		(["changed", "unclear"] as const).flatMap((why) => {
			const names = stayed.filter((one) => one.why === why).map(({ path }) => path);
			if (!names.length) return [];
			const [as, them] = names.length === 1 ? ["it is", "it"] : ["they are", "them"];
			const some = names.slice(0, 20).join(", ") + (names.length > 20 ? ` and ${names.length - 20} more` : "");
			return [`Left as ${as}, since something else ${why === "changed" ? "changed" : "may have changed"} ${them}: ${some}`];
		});

	/** The files are as they were by then, so a trouble with the rules is only told. */
	const ofRules = (work: () => string[]): string[] => {
		try {
			return work();
		} catch (error) {
			return [`Your rules stay as they are now: ${reason(error)}`];
		}
	};

	async function remove(id: string) {
		for (const { id: child, parent } of store.sessions()) if (parent === id) await remove(child);
		const talk = core.talk(id);
		await core.hold(talk);
		try {
			const folder = store.folder(id);
			if (!store.programs.claim(folder))
				throw new Error("This session works in another window of Arbor right now. Stop it there first.");
			store.programs.release(folder);
			core.endJobs(id); // They may have files of it open.
			store.remove(id);
		} catch (error) {
			talk.held = false;
			core.touch(id);
			throw error;
		}
		core.gone(id);
		await core.checkpoints
			.forget(id)
			.catch((error) => console.error(`The checkpoints of a session could not be removed: ${reason(error)}`));
	}

	return {
		sessions: async () => core.sessions(),
		async create(session) {
			const info = core.create(session, { by: "user" });
			if (session.model) servers.chose(session.model);
			return info;
		},
		async change(id, { asking, commands, ...change }: SessionChange) {
			const talk = core.talk(id);
			// By its type it is false or missing, but what a page sends has no type.
			if ((commands ?? false) !== false) throw new Error("Only your answer to a question allows all commands of a session.");
			if (commands === false) talk.yes.delete(COMMANDS);
			if (asking) talk.asking = asking;
			// Too low or too high is no fault: what counts is worked out where it is used.
			if (change.limit && !(change.limit > 0)) throw new Error("A limit is a number of tokens.");
			if (change.project && !store.projects.get().some((project) => project.id === change.project))
				throw new Error("This project is not there any more.");
			const fields = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
			if (Object.keys(fields).length) core.update(id, fields);
			else core.touch(id);
			if (change.model) servers.chose(change.model);
			core.lookAgain();
		},
		async remove(id) {
			await remove(store.session(id).id);
		},

		open: async (id) => core.open(id),
		close: async () => {}, // Nothing is kept for a page.
		older: async (id, before) => core.older(id, before),
		async item(id, number): Promise<Item> {
			const talk = core.talk(id);
			const live = talk.item(number);
			if (live) return live.type === "tool" && talk.turn ? talk.turn.calls.whole(live as ToolItem) : live;
			const item = readItem(store.log(id), number);
			if (!item) throw new Error("This is not in the chat any more.");
			return item;
		},

		async send(id, message) {
			if (!message.text.trim() && !message.files.length) throw new Error("The message is empty.");
			core.send(id, message, { by: "user" });
		},
		unqueue: async (id, queued) => core.unqueue(id, queued),
		async carryOut(id, message) {
			const talk = core.talk(id);
			const plans = store.session(id).mode === "plan" && !talk.turn && !talk.held && new Log(store.log(id)).restsOnPlan();
			core.update(id, { mode: "act" });
			if (!plans) return false;
			core.send(
				id,
				{ text: message.text.trim() ? message.text : "Carry out the plan.", files: message.files },
				{ by: "user" },
				SWITCHED,
			);
			return true;
		},
		async stop(id) {
			const talk = core.talk(id);
			if (!talk.turn && store.elsewhere.has(id))
				throw new Error("This session works in another window of Arbor. Stop it there.");
			talk.turn?.stop();
		},
		again: async (id) => core.again(id),
		async stopJob(id, job) {
			core.talk(id).jobs.get(job)?.stop();
		},
		async answer(id, item, answer) {
			const talk = core.talk(id);
			if (!talk.turn && store.elsewhere.has(id)) throw new Error("This session works in another window of Arbor. Answer it there.");
			talk.answer(item, answer);
		},
		async compact(id) {
			const talk = core.talk(id);
			if (store.session(id).recorded) throw new Error("This session is a recording, only to look at.");
			if (talk.turn) talk.turn.compact = true;
			else core.begin(talk, "compact");
		},

		async restore(id, item, { files, chat }) {
			if (!files && !chat) return [];
			const stayed = await whileAtRest(id, async () => {
				const message = findMessage(store.log(id), item);
				if (!message) throw new Error("There is no such message in this chat.");
				const stayed = files ? await core.checkpoints.restore(core.info(id), item) : [];
				const clean = await core.rules.ready(id, item);
				const talk = core.talk(id);
				const what = !files ? "The chat is as it was" : `The ${chat ? "chat and the files" : "files"} are as they were`;
				core.write(talk, (log) => {
					const { last } = log;
					const number = log.next++;
					const rules = ofRules(() => core.rules.back(id, item, number, files, clean));
					const text = [`${what} before the message "${titleOf(message.text, message.files)}"`, ...rules, ...left(stayed)].join(". ");
					const note = { id: number, at: Date.now(), text };
					const failed = chat && store.failed.has(id);
					log.add({ t: "back", to: chat ? item : null, files, ...(failed && { failed }), note });
					core.canUndo(talk, last, false);
					if (chat) {
						talk.change({ type: "cut", from: item });
						store.failed.delete(id);
					}
					talk.show({ type: "note", level: "info", ...note, undo: true });
				});
				return stayed.map(({ path }) => path);
			});
			core.update(id, chat ? { usage: null } : {}); // Other programs hear of it by that, too.
			return stayed;
		},
		async undoRestore(id) {
			const stayed = await whileAtRest(id, async () => {
				const talk = core.talk(id);
				const last = core.write(talk, (log) => log.last);
				if (last?.t !== "back")
					throw new Error(
						"There is nothing to take back: the last restore was undone already, or the chat went on after it.",
					);
				const stayed = last.files ? await core.checkpoints.undo(core.info(id)) : [];
				const clean = await core.rules.ready(id, last.note?.id ?? Infinity);
				core.write(talk, (log) => log.add({ t: "forth" }));
				const { note } = last;
				if (note) talk.change({ type: "set", id: note.id, fields: { undo: false, text: undone(note.text) } });
				if (last.to !== null) {
					talk.anew();
					if (last.failed) store.failed.add(id);
				}
				const rules = last.files && note ? ofRules(() => core.rules.forth(id, note.id, clean)) : [];
				for (const text of [...rules, ...left(stayed)]) core.note(id, text);
				return stayed.map(({ path }) => path);
			});
			core.update(id, {});
			return stayed;
		},

		chatFile: async (id) => chatFile(core, id),
		projects: async () => store.projects.whole(),
		async saveProject({ id, name, folder }) {
			if (!isFolder(folder)) throw new Error(`There is no folder ${folder}.`);
			const project = { id: id || newId(), name: name.trim() || basename(folder), folder };
			store.projects.change((all) =>
				all.some((one) => one.id === project.id)
					? all.map((one) => (one.id === project.id ? project : one))
					: [...all, project],
			);
			core.changed("projects");
			return project;
		},
		async removeProject(id) {
			store.projects.change((all) => all.filter((one) => one.id !== id));
			for (const session of store.sessions()) if (session.project === id) core.update(session.id, { project: null });
			core.changed("projects");
		},

		knownProviders: async () => [...core.models.known],
		providers: async () => store.providers.whole().map(({ saved, ...provider }) => provider),
		saveProvider: (provider, secrets) => servers.save(provider, secrets),
		removeProvider: (id) => servers.remove(id),
		models: (provider, fresh) => servers.models(provider, fresh),
		stats: async (id) => store.stats(store.session(id).id),
		async context(id) {
			const talk = core.talk(id);
			const { model } = store.session(id);
			const window = (model && store.model(model)?.info.context) || 0;
			const log = talk.turn?.log ?? new Log(store.log(id));
			return contextUse(core, talk, log, window);
		},
		totals: async (since) => store.totals(since),

		async settings() {
			store.settings.whole(); // Fails with what is wrong in it.
			return { table: core.settings, values: Object.fromEntries(core.settings.map(({ key }) => [key, core.setting(key)])) };
		},
		async set(key, value, was) {
			const setting = core.settings.find((one) => one.key === key);
			if (!setting) throw new Error(`There is no setting "${key}".`);
			if (value !== null && !fits(setting, value)) throw new Error(`"${setting.label}" can't have this value.`);
			// What is the same as the default isn't kept, so that a later version's text comes by itself.
			const same = setting.kind.type === "text" && bare(value) === bare(setting.default);
			store.set(key, same ? null : value, (kept) => {
				const now = fits(setting, kept) ? kept : setting.default;
				if (was !== undefined && (typeof now === "string" ? bare(now) !== bare(was) : JSON.stringify(now) !== JSON.stringify(was)))
					throw new Error(`"${setting.label}" was changed meanwhile, so nothing was saved. Look at it again.`);
			});
			core.changed("settings");
			core.lookAgain();
		},
		allowed: async () => store.allowed.whole(),
		async forbid(key, folder) {
			store.forbid(key, folder);
			core.changed("settings");
		},
		async keepFile(name, base64) {
			const folder = join(store.data, "pasted");
			mkdirSync(folder, { recursive: true });
			const path = join(folder, `${newId()}-${basename(name).replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(-100) || "file"}`);
			writeFileSync(path, Buffer.from(base64, "base64"));
			return path;
		},
		templates: async () => templates(),
		useTemplate: (id, look) => useTemplate(core, id, look),
	};
}

/** Puts in a chat that was made elsewhere. One with this id that is there already stays. */
export function adopt(core: Core, { info, messages }: PastSession) {
	const { store } = core;
	if (!/^[\w-][\w.-]{0,120}$/.test(info.id)) throw new Error(`"${info.id}" can't be the id of a session.`);
	if (store.has(info.id)) return;
	const kept: Kept = {
		id: info.id,
		title: info.title,
		folder: info.folder,
		project: info.project ?? null,
		origin: info.origin ?? { by: "user" },
		parent: info.parent ?? null,
		model: info.model ?? null,
		thinking: info.thinking ?? "default",
		limit: info.limit ?? null,
		mode: info.mode ?? "act",
		created: info.created,
		updated: info.updated,
		usage: info.usage ?? null,
		recorded: info.recorded,
	};
	const session: SessionInfo = { ...kept, state: "idle", asking: "auto", commands: false, jobs: [], queued: [] };
	const tools = new Map(
		core.sources
			.flatMap((source) => source.tools(session))
			.flatMap((tool) => [tool.name, ...(tool.also ?? [])].map((name) => [name, tool] as const)),
	);
	let next = 1;
	const lines: object[] = [];
	const add = (entry: Entry) => lines.push({ next, ...entry });
	/** The calls of the last answer that have no result yet. `was`: their id there; some servers give the same one again and again. */
	let calls: { was: string; now: string; id: number; args: string }[] = [];
	const taken = new Set<string>();
	for (const { at, from, message } of messages) {
		if (message.role === "user") {
			const entry: MessageEntry = {
				t: "message",
				id: next++,
				at,
				from: from ?? { by: "user" },
				text: message.text,
				files: message.files,
				sent: message.text,
				media: message.files,
				mode: kept.mode,
				day: dayOf(at),
			};
			add(entry);
			kept.title ||= titleOf(message.text, message.files);
		} else if (message.role === "model") {
			const old = message.answer.calls;
			calls = old.map(({ id: was, args }) => {
				const now = was && !taken.has(was) ? was : `call-${newId()}`;
				taken.add(now);
				return { was, now, id: 0, args };
			});
			const same = calls.every(({ was, now }) => was === now);
			const answer = same
				? message.answer
				: { ...message.answer, sealed: null, calls: old.map((call, n) => ({ ...call, id: calls[n].now })) };
			const thinking = answer.thinking.trim() ? next++ : null;
			const text = answer.text.trim() ? next++ : null;
			const ids = calls.map((call) => (call.id = next++));
			if (thinking !== null || text !== null || ids.length)
				add({ t: "answer", at, answer, ids: { thinking, text, calls: ids }, took: null });
		} else {
			for (const { id, name, ok, text, files } of message.results) {
				const found = calls.findIndex(({ was }) => was === id);
				if (found < 0) continue;
				const [call] = calls.splice(found, 1);
				const tool = tools.get(name);
				add({
					t: "result",
					id: call.id,
					at,
					call: call.now,
					tool: tool?.name ?? name,
					kind: tool?.kind ?? "read",
					state: ok ? "done" : "failed",
					title: `${name}${firstWords(call.args)}`,
					detail: "",
					detailKind: "text",
					text,
					media: files,
					files,
					session: null,
					took: null,
				});
			}
		}
	}
	store.add(kept, lines);
	core.tell({ type: "session", info: core.info(kept.id) });
}

/** The first text among a call's arguments, for its row: nearly always the path, the command or the words looked for. */
function firstWords(args: string): string {
	try {
		const first = Object.values(JSON.parse(args) as object).find((value) => typeof value === "string" && value.trim());
		return first ? ` ${titleOf(String(first), [])}` : "";
	} catch {
		return "";
	}
}
