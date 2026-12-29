/**
 * What the try-outs for a fresh Windows share, `sandbox.mjs` and `both.mjs`: in whose home they work, their report and its end, steps that can't hang, and VS Code with Arbor in it.
 * In Windows' sandbox or a VM that is thrown away the home and VS Code's profile are the real ones, as nobody else has them. With --vsix all is made up and out of sight.
 */
import { execFileSync } from "node:child_process"
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { constants, setPriority, userInfo } from "node:os"
import { delimiter, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { Code, must } from "./code.mjs"
import { wait } from "./page.mjs"
import { startServer } from "./server.mjs"
import { flat, stepsIn } from "./steps.mjs"
import { nobodysHome, OUT, VM_SIGN, World } from "./world.mjs"

/** What `--pack` lays together, beside Node: both try-outs, and all that they are made of. */
const PACKED = ["sandbox.mjs", "both.mjs", "fresh.mjs", "steps.mjs", "times.mjs", "code.mjs", "page.mjs", "hand.mjs", "world.mjs", "server.mjs", "calls.mjs", "desktop.ps1"]

/** `more`: words of its own on the command line, as `parseArgs` has them; `most`: after so many ms it ends, whatever it is at. */
export function fresh(name, { more = {}, most, words = false }) {
	const { values: given, positionals } = parseArgs({ allowPositionals: words, options: { out: { type: "string" }, code: { type: "string" }, vsix: { type: "string" }, pack: { type: "string" }, "throwaway-vm": { type: "boolean" }, slow: { type: "boolean" }, ...more } })
	if (given.pack) {
		const to = join(resolve(given.pack), "whole")
		mkdirSync(to, { recursive: true })
		copyFileSync(process.execPath, join(to, "../node.exe"))
		for (const file of PACKED) copyFileSync(join(import.meta.dirname, file), join(to, file))
		console.log(`Packed into ${resolve(given.pack)}`)
		process.exit(0)
	}
	const inSandbox = !given.vsix
	const refuse = (why) => (console.error(why), process.exit(2))
	if (inSandbox && !nobodysHome(userInfo().username, given["throwaway-vm"], existsSync(VM_SIGN))) refuse(`Without --vsix it works in the home of whoever is signed in, so only in Windows' sandbox, or in a VM that is thrown away: that takes both --throwaway-vm and the file ${VM_SIGN}.`)
	if (inSandbox && !given.out) refuse("--out <folder> is missing: where the result goes. Nothing is written beside the script.")
	if (!inSandbox) setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
	const out = resolve(given.out ?? join(OUT, name)), report = join(out, "result.txt")
	mkdirSync(out, { recursive: true })
	for (const file of readdirSync(out)) if (/^(result\.txt|made-up-chat\.md|\d\d-.*\.png)$/.test(file)) rmSync(join(out, file))
	writeFileSync(report, "")

	const w = new World(name, {})
	if (inSandbox) Object.assign(w, { home: userInfo().homedir, data: join(userInfo().homedir, ".arbor") })
	else {
		rmSync(w.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
		for (const folder of ["AppData/Roaming", "AppData/Local/Temp"]) mkdirSync(join(w.home, folder), { recursive: true })
	}
	const { env } = w
	/** `path`: the folders of the PATH; `more`: more of the environment. Both count from the next start of VS Code on. */
	const at = { given, positionals, inSandbox, out, w, path: (process.env.PATH ?? "").split(delimiter).filter(Boolean), more: {}, code: null, ends: () => {} }
	w.env = () => {
		const all = inSandbox ? Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ARBOR|VSCODE|ELECTRON)_?/i.test(name))) : env.call(w)
		return { ...Object.fromEntries(Object.entries(all).filter(([name]) => name.toLowerCase() !== "path")), Path: at.path.join(delimiter), ...at.more }
	}

	const begun = Date.now(), count = { ok: 0, wrong: 0, pictures: 0 }
	let step = "the start", over = false
	at.note = (text) => (appendFileSync(report, `${text}\r\n`), console.log(text))
	at.line = (ok, what, more = "") => {
		count[ok ? "ok" : "wrong"]++
		at.note(`${ok ? "ok   " : "WRONG"} ${what}${more ? `: ${flat(typeof more === "string" ? more : JSON.stringify(more)).slice(0, 700)}` : ""}`)
	}
	at.end = () => {
		if (over) return
		over = true
		at.note(`DONE ${count.ok} ok, ${count.wrong} WRONG, ${count.pictures} pictures, ${Math.round((Date.now() - begun) / 1000)} s`)
		at.ends(count.wrong)
		// With the desktop's script all that it began ends, too.
		at.code?.child?.kill()
		process.exit(count.wrong ? 1 : 0)
	}
	const broken = (error) => (at.line(false, step, `it broke off: ${error?.message ?? error}`), at.end())
	process.on("uncaughtException", broken).on("unhandledRejection", broken)
	setTimeout(() => (at.line(false, step, `it hung: ended after ${most(inSandbox) / 1000} s, and what comes after it wasn't tried`), at.end()), most(inSandbox))

	at.shot = async (name) => {
		const file = `${String(count.pictures + 1).padStart(2, "0")}-${name}.png`
		await at.code.window?.picture(join(out, file)).then(() => count.pictures++, (error) => console.log(error.message))
	}
	at.step = async (name, work, most = 80_000) => {
		step = name
		const [ok, note] = await Promise.race([
			Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message]), wait(most).then(() => [false, `nothing came of it in ${most / 1000} s`]),
		])
		at.line(ok, name, note)
		if (!ok && at.code?.window && at.code.child?.exitCode === null) {
			await Promise.race([at.shot(`WRONG-${name.slice(0, 24).replace(/\W+/g, "-")}`), wait(5000)])
			w.server?.release()
			await Promise.race([at.code.command("View: Close All Editors").catch(() => {}), wait(10_000)])
		}
		return ok
	}
	at.needs = async (name, work, most) => { if (!(await at.step(name, work, most))) throw new Error("without this the rest can't be tried") }

	/** Finds VS Code and Arbor in it, or installs `--vsix`. `ready` may still change what was installed. Gives the steps, and Arbor's version. */
	at.begin = async (ready = () => {}) => {
		const places = [given.code, "C:/Program Files/Microsoft VS Code", join(process.env.LOCALAPPDATA ?? "", "Programs/Microsoft VS Code")].filter(Boolean)
		const exe = places.find((folder) => existsSync(join(folder, "Code.exe")))
		await at.needs("VS Code is there", () => (must(exe, `in none of ${places.join(", ")}`), JSON.parse(readFileSync([join(exe, "resources/app/package.json"), ...readdirSync(exe).map((one) => join(exe, one, "resources/app/package.json"))].find((file) => existsSync(file)), "utf8")).version))
		const code = (at.code = new Code(w, { exe, usual: inSandbox }))
		w.server = await startServer({ key: "made-up-key-1123", levels: ["low", "medium", "high"] })
		let version
		if (inSandbox) {
			await at.needs("Arbor is installed", () => {
				must(!/Code\.exe/i.test(execFileSync("tasklist.exe", ["/fi", "imagename eq Code.exe"], { encoding: "utf8", timeout: 20_000, windowsHide: true })), "VS Code is open: close it first")
				version = /arbor\.arbor@([\d.]+)/i.exec(code.ask("--list-extensions", "--show-versions"))?.[1]
				must(version, "VS Code has no extension arbor.arbor")
				// Another program may have made it: the first page tells whether it counts.
				return `${version}${existsSync(w.data) ? `; there is a ${w.data} already` : ""}`
			})
		} else {
			await at.needs("All of it is in a made-up home", async () => (code.apart(), await code.standIn()))
			await at.needs("Arbor is installed", async () => (version = code.install(given.vsix).split("@")[1], await ready(), version))
		}
		return { me: stepsIn({ w, code, shot: at.shot }), code, version }
	}
	/** The last step. */
	at.closed = () => at.step("VS Code closes, and nothing is left running", async () => {
		await at.code.quit()
		const left = at.code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
		must(!left.length && !at.code.front, [left, at.code.front])
	})
	return at
}
