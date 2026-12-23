import { expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { tempFolder } from "../testing";
import { version } from "../package.json";
import { pack } from "./pack";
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
	const made = ["extension.cjs", "page.js", "page.css", "page.js.map", "arbor.mjs", "arbor-1.0.0.vsix", "files/tasks/look.sh"];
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
	expect(String(files.get("extension/LICENSE.txt"))).toContain("Apache License");
});

test("what is built already can be packed too", () => {
	const dist = join(import.meta.dirname, "../dist");
	if (!existsSync(join(dist, "extension.cjs"))) return;
	const { bytes } = pack(dist);
	unzip(bytes);
	expect(bytes.length).toBeLessThan(3_000_000);
});
