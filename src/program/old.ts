/** Where an Arbor before version 5 has its data: for the move, the vault, the memory and the command line it is one answer. */

import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Chats, providers and settings, and what only Arbor made. When its first start was called off, there are logs alone. */
const REAL = ["sessions", "settings", "arbor"];

/**
 * The folder above its `data`; undefined: there was none. The oldest ones kept their things in Cline's folder. That one counts
 * only by a sign that Cline never makes: something in `data/arbor`, or `hadArbor`, when there is something in VS Code's own folder
 * for Arbor. An early Arbor with neither can't be told from Cline: then it is Cline's, and nobody's chats are taken unasked.
 */
export function oldFolder(home = homedir(), hadArbor = false): string | undefined {
	const [own, clines] = [join(home, ".arbor"), join(home, ".cline")];
	// The move writes it down when it begins. What came into being since then doesn't count.
	const { from } = orNull(() => JSON.parse(readFileSync(join(own, "moved.json"), "utf8"))) ?? {};
	if (from && typeof from === "string") return from;
	if (REAL.some((name) => holds(join(own, "data", name)))) return own;
	return holds(join(clines, "data", hadArbor ? "" : "arbor")) ? clines : undefined;
}

const holds = (folder: string) => !!orNull(() => readdirSync(folder))?.length;

function orNull<T>(read: () => T): T | null {
	try {
		return read();
	} catch {
		return null;
	}
}
