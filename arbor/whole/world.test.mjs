import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { test } from "node:test"
import { Code } from "./code.mjs"
import { nobodysHome, OUT, takeFromBin, withoutTheirApp, World } from "./world.mjs"

for (const [user, asked, sign, may] of [
	["WDAGUtilityAccount", undefined, false, true],
	["WDAGUtilityAccount", undefined, true, true],
	["WDAGUtilityAccount", true, false, true],
	["WDAGUtilityAccount", true, true, true],
	["nora", undefined, false, false],
	["nora", undefined, true, false],
	["nora", true, false, false],
	["nora", true, true, true],
])
	test(`${user}, ${asked ? "with" : "without"} --throwaway-vm, ${sign ? "with" : "without"} the file: ${may ? "starts" : "refused"}`, () =>
		assert.equal(nobodysHome(user, asked, sign), may))

test("no try-out can find the Windows app that is installed: its folder is a made-up one, or nothing starts", async () => {
	const made = join(OUT, "run/hats/home/AppData/Local"), w = new World("hats", {})
	assert.equal(w.env().LOCALAPPDATA, made)
	for (const good of [made, made.toUpperCase(), made.replaceAll("\\", "/")]) assert.ok(withoutTheirApp({ LocalAppData: good }))
	const bad = [process.env.LOCALAPPDATA, join(homedir(), "AppData/Local"), "", undefined, "AppData/Local", join(made, "../../../../../../../.."), `${OUT}-other`]
	for (const place of bad) assert.throws(() => withoutTheirApp({ LOCALAPPDATA: place }), /LOCALAPPDATA/)
	assert.throws(() => withoutTheirApp({}), /LOCALAPPDATA is nothing/)
	assert.throws(() => withoutTheirApp({ LOCALAPPDATA: made, LocalAppData: bad[1] }), /LOCALAPPDATA/)
	// By the ways that all scripts take.
	await assert.rejects(new World("hats", { command: ["-e", ""] }).start({ LOCALAPPDATA: bad[1] }), /LOCALAPPDATA/)
	const code = new Code(Object.assign(w, { env: () => ({ ...process.env, LOCALAPPDATA: bad[1] }) }))
	for (const begins of [() => code.run(), () => code.ask("--version"), () => code.install("made-up.vsix")]) assert.throws(begins, /LOCALAPPDATA/)
	rmSync(w.folder, { recursive: true })
})

test("takeFromBin takes out one file by the whole path in its record, and leaves all else", () => {
	const bin = join(OUT, "a-made-up-bin"), shop = "C:\\Made-up shop"
	rmSync(bin, { recursive: true, force: true })
	mkdirSync(bin, { recursive: true })
	const head = (version, room) => { const bytes = Buffer.alloc(room); bytes.writeBigUInt64LE(version); return bytes }
	/** As Windows 10 and 11 write it: with the path's length. */
	const newer = (path) => { const bytes = head(2n, 28 + 2 * (path.length + 1)); bytes.writeUInt32LE(path.length + 1, 24); bytes.write(path, 28, "utf16le"); return bytes }
	/** As Windows 7 did: with room for 260 letters. */
	const older = (path) => { const bytes = head(1n, 544); bytes.write(path, 24, "utf16le"); return bytes }
	const put = (name, record, thing = "made up") => { writeFileSync(join(bin, `$I${name}`), record); if (thing !== null) writeFileSync(join(bin, `$R${name}`), thing) }
	const files = { "AAAAAA.txt": newer(`${shop}\\old.txt`), "BBBBBB.txt": older(`${shop}\\older.txt`), "CCCCCC.txt": newer(`${shop}\\قبعة قديمة.txt`) }
	const others = {
		"DDDDDD.txt": newer(`${shop}\\other\\old.txt`), "EEEEEE.txt": older("D:\\Made-up shop\\old.txt"), EEEEE1: newer(`${shop}\\old`), "EEEEE2.txt": newer(`${shop}\\old.txt.txt`), "EEEEE3.txt": newer("old.txt"),
		"FFFFF1.txt": Buffer.alloc(0), "FFFFF2.txt": newer(`${shop}\\old.txt`).subarray(0, 40), "FFFFF3.txt": older(`${shop}\\old.txt`).subarray(0, 100), "FFFFF4.txt": Buffer.concat([head(3n, 28), newer(`${shop}\\old.txt`).subarray(28)]),
	}
	for (const [name, record] of Object.entries({ ...files, ...others })) put(name, record)
	put("GGGGGG.txt", newer(`${shop}\\old.txt`), null) // The thing itself is gone.
	put("HHHHHH", newer(`${shop}\\old.txt`), null)
	mkdirSync(join(bin, "$RHHHHHH")) // A folder that had this name.
	writeFileSync(join(bin, "desktop.ini"), "")
	const left = readdirSync(bin).filter((name) => !Object.keys(files).includes(name.slice(2)))

	assert.equal(takeFromBin(`${shop}\\nothing.txt`, bin), 0)
	assert.equal(readdirSync(bin).length, left.length + 6)
	assert.equal(takeFromBin("c:/made-up shop/OLD.txt", bin), 1)
	assert.deepEqual([existsSync(join(bin, "$IAAAAAA.txt")), existsSync(join(bin, "$RAAAAAA.txt"))], [false, false])
	assert.equal(takeFromBin(`${shop}\\old.txt`, bin), 0)
	assert.equal(takeFromBin(`${shop}\\older.txt`, bin), 1)
	assert.equal(takeFromBin(`${shop}\\قبعة قديمة.txt`, bin), 1)
	assert.deepEqual(readdirSync(bin), left)
	assert.equal(takeFromBin(`${shop}\\old.txt`, join(bin, "nowhere")), 0)
	assert.equal(takeFromBin(resolve("old.txt"), bin), 0) // One record has only a name.
	rmSync(bin, { recursive: true })
})
