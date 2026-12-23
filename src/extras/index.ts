/** What a session has beside its files and commands: the memory of all sessions, a browser, and timers. */

import { join } from "node:path";
import type { Browser, Memory, ToolSource } from "../api";
import { Tabs } from "./browser";
import { BrowserTools } from "./browser/tools";
import { SessionMemory } from "./memory";
import { Timers } from "./timers";

/** `data`: Arbor's folder. This part keeps to `extras` in it. In `data` there is what the Arbor before this one left. */
export function openExtras(data: string): { source: ToolSource; memory: Memory; browser: Browser } {
	const folder = join(data, "extras");
	const memory = new SessionMemory(join(folder, "memory"), join(data, "data"));
	const timers = new Timers(join(folder, "timers"));
	const tabs = new Tabs(join(folder, "browser"));
	const browser = new BrowserTools(tabs, join(folder, "browser", "pictures"), (session, lines) => memory.add(session, lines));
	return {
		memory: memory.memory,
		browser: tabs.browser,
		source: {
			settings: memory.source.settings,
			start: (host) => {
				memory.source.start?.(host);
				tabs.host = host;
				timers.source.start?.(host);
			},
			tools: (session) => [...memory.source.tools(session), ...browser.tools, ...timers.source.tools(session)],
			turnEnded: (session, items) => memory.source.turnEnded?.(session, items),
			sessionGone: (session) => {
				tabs.forget(session);
				browser.forget(session);
				timers.source.sessionGone?.(session);
			},
			stop: async () => void (await Promise.all([memory.source.stop?.(), tabs.end(), timers.source.stop?.()])),
		},
	};
}
