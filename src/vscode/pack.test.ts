import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { build } from "../build";
import { version } from "../package.json";
import { tempFolder } from "../testing";
import { code, home, madeUpContext, until, Uri } from "./made-up.test";
import { hasNews, pack } from "./pack";
import about from "./package.json";

/** Reads a zip file by its table, as VS Code does. */
function unzip(bytes: Buffer): Map<string, Buffer> {
	const end = bytes.length - 22;
	expect(bytes.readUInt32LE(end)).toBe(0x06054b50);
	const files = new Map<string, Buffer>();
	let at = bytes.readUInt32LE(end + 16);
	expect(at + bytes.readUInt32LE(end + 12)).toBe(end);
	for (let count = bytes.readUInt16LE(end + 10); count > 0; count--) {
		expect(bytes.readUInt32LE(at)).toBe(0x02014b50);
		const [crc, packed, size, length] = [
			bytes.readUInt32LE(at + 16), bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 24), bytes.readUInt16LE(at + 28),
		];
		const [start, name] = [bytes.readUInt32LE(at + 42), String(bytes.subarray(at + 46, at + 46 + length))];
		expect(String(bytes.subarray(start + 30, start + 30 + length))).toBe(name);
		const content = inflateRawSync(bytes.subarray(start + 30 + length, start + 30 + length + packed));
		expect([content.length, crc32(content)]).toEqual([size, crc]);
		files.set(name, content);
		at += 46 + length;
	}
	expect(at).toBe(end);
	return files;
}

test("the package holds what it needs and nothing else", () => {
	const dist = tempFolder();
	mkdirSync(join(dist, "files/tasks"), { recursive: true });
	const made = ["extension.cjs", "page.js", "page.css", "page.js.map", "LICENSE.txt", "arbor.mjs", "arbor-1.0.0.vsix", "files/tasks/look.sh"];
	for (const file of made) writeFileSync(join(dist, file), `${file}\n`);
	const { name, bytes } = pack(dist);
	expect(name).toBe(`arbor-${version}.vsix`);
	expect(pack(dist).bytes.equals(bytes)).toBe(true);
	const files = unzip(bytes);
	const names = [...files.keys()];
	expect(names.slice(0, 2)).toEqual(["[Content_Types].xml", "extension.vsixmanifest"]);
	expect(names.filter((one) => one.startsWith("extension/dist/"))).toEqual(
		["extension.cjs", "files/tasks/look.sh", "page.css", "page.js"].map((one) => `extension/dist/${one}`),
	);
	expect(names.filter((one) => /\.(map|ts|vsix)$|arbor\.mjs|test/.test(one))).toEqual([]);
	expect(String(files.get("extension/dist/files/tasks/look.sh"))).toBe("files/tasks/look.sh\n");

	const inside = JSON.parse(String(files.get("extension/package.json"))) as typeof about;
	expect(inside).toEqual({ ...about, version });
	const wanted = [
		inside.main, inside.icon, ...inside.contributes.walkthroughs[0].steps.map(({ media }) => media.markdown), "LICENSE.txt",
		"icons-license.txt", "readme.md",
	];
	for (const file of wanted) expect(names).toContain(`extension/${file.replace("./", "")}`);
	const manifest = String(files.get("extension.vsixmanifest"));
	expect(manifest).toContain(`Id="arbor" Version="${version}" Publisher="arbor"`);
	for (const [, path] of manifest.matchAll(/Path="([^"]+)"/g)) expect(names).toContain(path);
	const top = join(import.meta.dirname, "../..");
	expect(files.get("extension/LICENSE.txt")).toEqual(readFileSync(join(top, "LICENSE")));
	expect(files.get("extension/NOTICE.txt")).toEqual(readFileSync(join(top, "NOTICE")));
});

test("no package without a line about its version", () => {
	const news = "# What's new\n\n## 5.1.0 · 1 January 2027\n\n**New**\n\n- **A thing.** It is there.\n\n## 5.0.1 · 2 December 2026\n\n**New**\n";
	expect(() => hasNews("5.1.0", news)).not.toThrow();
	for (const version of ["5.0.1", "5.1", "5.1.1"]) expect(() => hasNews(version, news)).toThrow(`Nothing says what is new in ${version}.`);
});

test("the package is whole: it starts from nothing but its own files, and shows the example", async () => {
	const { bytes } = pack(await build());
	expect(bytes.length).toBeLessThan(3_000_000);
	const folder = tempFolder();
	const files = unzip(bytes);
	for (const [name, content] of files) {
		mkdirSync(dirname(join(folder, name)), { recursive: true });
		writeFileSync(join(folder, name), content);
	}
	const at = join(folder, "extension");
	const own = tempFolder();
	mkdirSync(join(own, ".arbor/connect"), { recursive: true });
	writeFileSync(join(own, ".arbor/connect/mcp.json"), '{"mcpServers":{}}'); // Else it asks servers on the internet for their tools.
	writeFileSync(join(own, ".arbor/connect/mcp-kept.json"), '{"/brought":["exa","firecrawl"]}');
	process.env.HOME = process.env.USERPROFILE = own;
	Object.assign(code, { panels: [], said: [] });
	const extension = createRequire(join(at, "package.json"))(join(at, about.main)) as typeof import("./index");
	try {
		extension.activate(Object.assign(madeUpContext(), { extensionUri: Uri.file(at) }) as never);
		await code.run("arbor.lookAtExample");
		await until(() => code.panels.length);
		expect(code.said).toEqual([]);
		const [panel] = code.panels;
		const { place } = (await panel.ask("shell", "begin")) as { place: { session: string } };
		const { items } = (await panel.ask("backend", "open", place.session)) as { items: unknown[] };
		expect(items.length).toBeGreaterThan(5);
		const skills = (await panel.ask("workspace", "skills", own)) as { name: string }[];
		expect(skills.map(({ name }) => name)).toContain("arbor-media");
		const wanted = [...panel.loads.at(-1)!.matchAll(/(?:href|src)="https:\/\/made\.up([^"]+)"/g)].map(([, path]) => path);
		expect(wanted.length).toBe(2);
		for (const path of [...wanted, panel.iconPath!.path]) expect(existsSync(new Uri("file", path).fsPath), path).toBe(true);
	} finally {
		await extension.deactivate();
		process.env.HOME = process.env.USERPROFILE = home;
	}
}, 60_000);
