#!/usr/bin/env node
/** The command line program, and the page in a browser. */

import { version } from "../package.json";

const [first] = process.argv.slice(2);
if (first === "--version") {
	console.log(version);
} else {
	console.error("Arbor's command line is not written yet. There is only: arbor --version");
	process.exitCode = 1;
}
