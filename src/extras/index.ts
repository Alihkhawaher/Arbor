/** What a session has beside its files and commands: the memory of all sessions, a browser, timers, schedules that begin new ones, and what the bell tells. */

import { join } from "node:path";
import type { Browser, Event, Memory, Notices, OldArbor, Schedules, ToolSource } from "../api";
import { windowsApp } from "../net";
import { Tabs } from "./browser";
import { SETTINGS } from "./browser/ads";
import { BrowserTools } from "./browser/tools";
import { SessionMemory } from "./memory";
import { Bell } from "./notices";
import { Timetable } from "./schedules";
import { Timers } from "./timers";

/** `data`: Arbor's folder. This part keeps to `extras` in it. `old`: its memory is only read. `once`: the program ends after one turn. `chat`: it shows only the sessions that are open in it. */
export function openExtras(data: string, old?: OldArbor, once = false, chat = false): {
	source: ToolSource; memory: Memory; browser: Browser; schedules: Schedules; notices: Notices;
	heard(event: Event): void; // All that the engine tells its pages, for the notices.
} {
	const folder = join(data, "extras");
	const memory = new SessionMemory(join(folder, "memory"), old && join(old.folder, "data"));
	const timers = new Timers(join(folder, "timers"), once, chat);
	const timetable = new Timetable(join(folder, "schedules"), once || chat);
	const bell = new Bell(join(folder, "notices.jsonl"));
	timetable.bell = bell.schedules;
	const tabs = new Tabs(join(folder, "browser"));
	tabs.find = windowsApp;
	const browser = new BrowserTools(tabs, join(folder, "browser", "pictures"), (session, lines) => memory.add(session, lines));
	return {
		memory: memory.memory,
		browser: tabs.browser,
		schedules: timetable.schedules,
		notices: bell.notices,
		// Who runs one turn, or the plain terminal, sees for themself what comes of it.
		heard: once || chat ? () => {} : bell.heard,
		source: {
			settings: [...(memory.source.settings ?? []), ...SETTINGS],
			start: (host) => {
				memory.source.start?.(host);
				tabs.host = host;
				setImmediate(() => browser.tidy(host.sessions()));
				timers.source.start?.(host);
				timetable.start(host);
				if (!once && !chat) bell.start(host);
			},
			tools: (session) => [...memory.source.tools(session), ...browser.tools, timers.tool, timetable.tool],
			turnEnded: (session, items) => {
				memory.source.turnEnded?.(session, items);
				browser.turnEnded(session.id, items);
			},
			switched: (session) => tabs.suit(session),
			changed: (what) => {
				memory.source.changed?.(what);
				if (what === "settings") tabs.settled();
			},
			sessionGone: (session) => {
				// A picture that another program holds open can't be deleted: it goes at the next start. The timers must go all the same.
				for (const forget of [() => timers.source.sessionGone?.(session), () => tabs.forget(session), () => browser.forget(session)]) {
					try {
						forget();
					} catch (error) {
						console.error(`Not all of a deleted session could be removed: ${error instanceof Error ? error.message : error}`);
					}
				}
			},
			stop: async () => void (await Promise.all([memory.source.stop?.(), tabs.end(), timers.source.stop?.(), timetable.stop()])),
		},
	};
}
