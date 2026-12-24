import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, bundleExtension, copyFiles, refusePaths, styles } from "./build";
import { version } from "./package.json";
import { tempFolder } from "./testing";

/** In Node, as in VS Code and for the user of the command line; Bun would forgive more. */
const node = (...args: string[]) => execFileSync("node", args, { encoding: "utf8" }).trim();

test("the three bundles are built and work where they belong", async () => {
	const dist = await build();
	expect(node(join(dist, "arbor.mjs"), "--version")).toBe(version);

	const load = `const module_ = require("node:module"); const load = module_._load;
		module_._load = (name, ...rest) => name === "vscode" ? {} : load(name, ...rest);
		const extension = require(process.argv[1]);
		console.log(Object.entries(extension).map(([name, what]) => name + ": " + typeof what).sort().join());`;
	expect(node("-e", load, join(dist, "extension.cjs"))).toBe("activate: function,deactivate: function");

	const page = readFileSync(join(dist, "page.js"), "utf8");
	expect(page).toContain("acquireVsCodeApi");
	expect(/\bnode:|\brequire\(/.test(page)).toBe(false);
	expect(existsSync(join(dist, "page.css"))).toBe(true);

	// What `dist` holds may be handed on as it is.
	for (const [name, from] of [["LICENSE.txt", "../LICENSE"], ["NOTICE.txt", "../NOTICE"], ["icons-license.txt", "view/icons/LICENSE"]])
		expect(readFileSync(join(dist, name)).equals(readFileSync(join(import.meta.dirname, from))), name).toBe(true);

	// As before Node 22.13, which has its SQLite only with a switch.
	const { status, stdout, stderr } = spawnSync("node", ["--no-experimental-sqlite", join(dist, "arbor.mjs"), "--version"], { encoding: "utf8" });
	expect([status, stdout]).toEqual([1, ""]);
	expect(stderr).toMatch(/^Arbor needs Node 22\.13 or later.*This is v\d+[.\d]+\.\n$/);
}, 30_000);

test("the extension asks for http, https, net and tls by their bare names, for VS Code's proxy", async () => {
	const folder = tempFolder();
	writeFileSync(join(folder, "one.ts"), `import { request } from "node:http"; import * as https from "node:https"; import net from "node:net";
		import { readFileSync } from "node:fs"; import http2 from "node:http2";
		export const all = async () => [request, https.request, net.connect, (await import("node:tls")).connect, readFileSync, http2.connect].map((one) => typeof one);`);
	await bundleExtension(join(folder, "one.ts"), folder);
	const made = readFileSync(join(folder, "extension.cjs"), "utf8");
	expect(made.match(/["'\`]node:(https?|net|tls)["'\`]/g)).toBeNull();
	for (const name of ["http", "https", "net", "tls", "node:fs", "node:http2"]) expect(made).toMatch(new RegExp(`["'\`]${name}["'\`]`));
	expect(node("-e", "require(process.argv[1]).all().then((all) => console.log(all.join()))", join(folder, "extension.cjs"))).toBe(Array(6).fill("function").join());
}, 30_000);

test("no path of the computer that builds goes out", async () => {
	const folder = tempFolder();
	writeFileSync(join(folder, "page.js"), "const at = import.meta.url;");
	refusePaths(folder);
	for (const path of [import.meta.dirname, JSON.stringify(import.meta.dirname), import.meta.dirname.replaceAll("\\", "/")]) {
		writeFileSync(join(folder, "page.js"), `const at = ${path}/one.ts`);
		expect(() => refusePaths(folder)).toThrow("page.js has the path");
	}
});

test("the page's stylesheets are together as they were written", () => {
	const folder = tempFolder();
	mkdirSync(join(folder, "parts"));
	writeFileSync(join(folder, "look.css"), "a { color: light-dark(#fff, #000); }\n");
	writeFileSync(join(folder, "parts/box.css"), "b {}\n");
	writeFileSync(join(folder, "look.ts"), "");
	expect(styles(folder)).toBe("a { color: light-dark(#fff, #000); }\n\nb {}\n");
});

test("what a part brings along goes out byte for byte", () => {
	const [from, to] = [tempFolder(), tempFolder()];
	mkdirSync(join(from, "tasks/files/deep"), { recursive: true });
	mkdirSync(join(from, "engine"));
	const bytes = Buffer.from("#!/bin/sh\necho one\r\n\0\xff", "latin1");
	writeFileSync(join(from, "tasks/files/deep/look.sh"), bytes);
	copyFiles(from, to);
	expect(readFileSync(join(to, "files/tasks/deep/look.sh")).equals(bytes)).toBe(true);
	expect(existsSync(join(to, "files/engine"))).toBe(false);
});
