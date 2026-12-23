/** Session memory, the browser, timers. */

import type { Browser, Memory, ToolSource } from "../api";

export function openExtras(_parts: { data: string }): { source: ToolSource; memory: Memory; browser: Browser } {
	throw new Error("src/extras is not written yet.");
}
