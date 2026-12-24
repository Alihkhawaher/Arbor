/** `index.ts` takes this before all else: an older Node would fail much later, at the vault or the memory, in words of its own. */

import { writeSync } from "node:fs";
import { isBuiltin } from "node:module";

if (!isBuiltin("node:sqlite")) {
	writeSync(2, `Arbor needs Node 22.13 or later, and of Node 23 the 23.4. This is ${process.version}.\n`);
	process.exit(1);
}
