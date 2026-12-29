import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";
import { windowsApp } from ".";

/** As `reg query` writes it. Nothing here is ever started. */
const entry = (version: string) => async () => `\r\nHKEY_CURRENT_USER\\Software\\Made\\Up\r\n    DisplayVersion    REG_SZ    ${version}\r\n\r\n`;

test("the Windows app is found when it is there and new enough, else a sentence says which of the two is missing", async () => {
	const folder = tempFolder();
	const NONE = "This needs Arbor's Windows app, which isn't installed.";
	expect(await windowsApp(folder, entry("0.1.26"))).toBe(NONE);
	expect(await windowsApp("", entry("0.1.26"))).toBe(NONE);
	const file = join(folder, "Programs", "Arbor", "arbor.exe");
	mkdirSync(file, { recursive: true });
	expect(await windowsApp(folder, entry("0.1.26"))).toBe(NONE); // A folder of that name is no program.
	const other = tempFolder();
	const there = join(other, "Programs", "Arbor", "arbor.exe");
	mkdirSync(join(there, ".."), { recursive: true });
	writeFileSync(there, "made up"); // It came meanwhile.
	for (const version of ["0.1.26", "0.1.100", "0.2.0", "1.0.0", "0.10.3"]) {
		const { file: found, cwd } = await windowsApp(other, entry(version)) as { file: string; cwd: string };
		expect([version, found, cwd.endsWith("System32")]).toEqual([version, there, true]);
	}
	for (const version of ["0.1.9", "0.1.25", "0.0.99", "0.1"])
		expect(await windowsApp(other, entry(version))).toBe(`This needs Arbor's Windows app 0.1.26 or later, and ${version} is installed. Update it first.`);
	for (const none of ["", "new"]) expect(await windowsApp(other, entry(none))).toBe("This needs Arbor's Windows app 0.1.26 or later. Update it first.");
});

test.if(process.platform !== "win32")("elsewhere there is none", async () => {
	expect(await windowsApp()).toContain("only on Windows");
});

test.if(process.platform === "win32")("Windows itself is asked for the version, quickly, whether it is installed or not", async () => {
	const folder = tempFolder();
	mkdirSync(join(folder, "Programs", "Arbor"), { recursive: true });
	writeFileSync(join(folder, "Programs", "Arbor", "arbor.exe"), "made up");
	const found = await windowsApp(folder); // Its version is this computer's own, so any of the three answers is right.
	expect(typeof found === "string" ? found : "").toMatch(/^$|or later\. Update|or later, and \d[\d.]+ is installed/);
}, 5_000);
