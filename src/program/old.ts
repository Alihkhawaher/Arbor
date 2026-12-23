/** Where an Arbor before version 5 has its data: for the move, the vault, the memory and the command line it is one answer. */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The folder above its `data`; undefined: there was none. The oldest ones had no folder of their own and kept their things in Cline's. */
export function oldFolder(home = homedir()): string | undefined {
	const places = [[".arbor", "data"], [".cline", join("data", "arbor")]];
	const found = places.find(([folder, sign]) => existsSync(join(home, folder, sign)));
	return found && join(home, found[0]);
}
