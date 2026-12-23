import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "./build";
import { version } from "./package.json";

/** In Node, as in VS Code and for the user of the command line; Bun would forgive more. */
const node = (...args: string[]) => execFileSync("node", args, { encoding: "utf8" }).trim();

test("the three bundles are built and work where they belong", async () => {
	const dist = await build();
	expect(node(join(dist, "arbor.mjs"), "--version")).toBe(version);

	const load = `const module_ = require("node:module"); const load = module_._load;
		module_._load = (name, ...rest) => name === "vscode" ? {} : load(name, ...rest);
		const extension = require(process.argv[1]); extension.activate({ subscriptions: [] }); extension.deactivate();
		console.log(Object.keys(extension).sort().join());`;
	expect(node("-e", load, join(dist, "extension.cjs"))).toBe("activate,deactivate");

	const page = readFileSync(join(dist, "page.js"), "utf8");
	expect(page).toContain("acquireVsCodeApi");
	expect(/\bnode:|\brequire\(/.test(page)).toBe(false);
}, 30_000);
