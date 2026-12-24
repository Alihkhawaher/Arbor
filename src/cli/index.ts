#!/usr/bin/env node
/** The command line program, and the page in a browser. */

import "./node";
import { type Around, main } from "./main";
import { openArbor } from "./open";

const stopper = new AbortController();
let asked = 0;
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
	process.on(signal, () => {
		// The second time it doesn't wait for what is still to be written.
		if (++asked > 1) process.exit(130);
		stopper.abort();
	});
}
// Whoever read the output has had enough of it, as `head` has.
process.stdout.on("error", (error: NodeJS.ErrnoException) => process.exit(error.code === "EPIPE" ? 0 : 1));

const around: Around = {
	input: process.stdin, output: process.stdout, errors: process.stderr, env: process.env, signal: stopper.signal, files: import.meta.dirname,
};
const code = await main(process.argv.slice(2), openArbor, around);
// What is on its way into a pipe must be out before the end.
process.stdout.write("", () => process.stderr.write("", () => process.exit(code)));
