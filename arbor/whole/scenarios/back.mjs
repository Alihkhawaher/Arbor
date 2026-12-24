/** Back to before a message in a folder that others work in too: only what the session itself changed goes back. */

import { execFileSync, spawn } from "node:child_process"
import { readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { edit, read, run, write } from "../calls.mjs"
import { until, wait } from "../world.mjs"

const [GREET, NAMES] = ["src/greet.js", "src/names.js"]
/** What the first session changes, and what the second one and the user do. The user goes on with one of its files: that stays, and is named. */
const OWN = [GREET, "note.txt", "made.txt"]
const SHARED = "list.txt"
const OTHERS = [NAMES, "shoes.txt", "test.js", "mine.txt", SHARED]
const FIRST = "Write a note and say Hallo"

const files = (w, names = [...OWN, ...OTHERS]) => Object.fromEntries(names.map((name) => [name, w.read(name)]))
/** Says which of these files is another than it should be. */
const same = (w, what, wanted) => {
	const now = files(w, Object.keys(wanted))
	const wrong = Object.keys(wanted).filter((name) => now[name] !== wanted[name])
	return w.check(what, !wrong.length, wrong.map((name) => `${name} is ${JSON.stringify(now[name])}, not ${JSON.stringify(wanted[name])}`).join("\n"))
}

/** One session writes, another one changes other files, the user edits and commits by hand, and the first one goes on. */
async function together(w, h) {
	const before = files(w)
	await h.begin()
	await h.bypass()
	w.server.script(FIRST, [{ calls: [write("note.txt", "One\n"), write(SHARED, "Caps\n"), edit(GREET, '"Hello, "', '"Hallo, "')] }, { say: "The note is there." }])
	await h.say(FIRST)
	await h.sees("The note is there.")
	await h.rests()

	const other = await w.hand()
	await other.begin()
	await other.bypass()
	w.server.script("Add Lina and the shoes", [{ calls: [edit(NAMES, '"Omar"', '"Omar", "Lina"'), write("shoes.txt", "Red\n")] }, { say: "Lina is in." }])
	await other.say("Add Lina and the shoes")
	await other.sees("Lina is in.")
	await other.rests()
	w.write("test.js", `${w.read("test.js")}// By hand\n`)
	w.write("mine.txt", "By hand\n")
	w.write(SHARED, "Caps\nBy hand\n")
	w.git("add", NAMES)
	w.git("-c", "user.name=Made Up", "-c", "user.email=made-up@example.invalid", "commit", "-qm", "Lina")

	w.server.script("Now a second line", [{ calls: [edit("note.txt", "One\n", "One\nTwo\n")] }, { calls: [run(`node -e "fs.writeFileSync('made.txt', 'By a command')"`)] }, { say: "Two lines now." }])
	await h.say("Now a second line")
	await h.allow() // It asks in Bypass too: such a command may write over what has no copy.
	await h.sees("Two lines now.")
	await h.rests()
	return { other, before, all: files(w), first: h.items.find(({ text }) => text === FIRST) }
}
const pick = (all, names) => Object.fromEntries(names.map((name) => [name, all[name]]))

/** Others go on after the session was taken back. */
async function goOn(w, other) {
	if (other) {
		w.server.script("And blue shoes", [{ calls: [edit("shoes.txt", "Red\n", "Red\nBlue\n"), write("late.txt", "Late\n")] }, { say: "Blue ones too." }])
		await other.say("And blue shoes")
		await other.sees("Blue ones too.")
		await other.rests()
	} else w.write("shoes.txt", "Red\nBlue\n"), w.write("late.txt", "Late\n")
	w.write("test.js", `${w.read("test.js")}// By hand, later\n`)
	return files(w, [...OTHERS, "late.txt"])
}
/** Its own that stayed, and nothing else: what it never touched needs no word. */
const isNamed = (text) => text.includes(SHARED) && ![...OWN, ...OTHERS].some((name) => name !== SHARED && text.includes(name))
/** What the restore says that can be undone now. */
const notes = (h) => h.all("note").findLast(({ undo }) => undo)?.text ?? ""

export default {
	"back-among-others": {
		about: "Two sessions and the user in one folder: one is taken back, by restoring and by 'Change and send again', and that is undone after more work of the others", needs: ["tools"],
		async run(w, h) {
			const { other, before, all, first } = await together(w, h)
			let theirs = pick(all, OTHERS)
			for (const how of ["Restore both", "Change and send again"]) {
				await h.back(first, how)
				await w.comes(`${how}: the chat is back`, () => !h.items.some(({ text }) => text === "Two lines now."))
				same(w, `${how}: the session's own files are as before it`, pick(before, OWN))
				same(w, `${how}: what the others changed stays`, theirs)
				await w.comes(`${how}: the chat names what stays of its own`, () => isNamed(notes(h)), 3000).then((ok) => ok || w.check(`It says: ${notes(h) || "nothing"}`, false))
				await h.picture(w.shot(how === "Restore both" ? "back" : "again"))
				theirs = await goOn(w, other)
				await h.undo()
				await w.comes(`${how}, undone: the chat is there again`, () => h.items.some(({ text }) => text === "Two lines now."))
				same(w, `${how}, undone: the session's files are there again`, pick(all, OWN))
				same(w, `${how}, undone: no later work is lost`, theirs)
				w.write("shoes.txt", "Red\n")
				theirs["shoes.txt"] = "Red\n"
			}
			await h.back(h.items.find(({ text }) => text === FIRST), "Change and send again")
			w.server.script("Write no note", { say: "No note, then." })
			await h.say("Write no note")
			await h.sees("No note, then.")
			await h.rests()
			same(w, "Sent again in other words: the session's own files stay gone", pick(before, OWN))
			same(w, "And the others' work is still there", theirs)
			w.check("The user's commit is as it was", w.git("log", "--format=%s").trim() === "Lina\nThe greeter" && !w.git("diff", "--cached").trim(), w.git("status", "-s"))
		},
		last: { gaps: 2 }, // Undone, the chat is another one: whoever shows it is made to open it again.
	},

	"back-line-ends": {
		about: "A restore where git turns line ends (core.autocrlf=true, .gitattributes): each file comes back with the bytes it had", needs: ["tools"],
		async run(w, h) {
			const texts = {
				"unix.txt": "one\ntwo\nthree\n", "windows.txt": "one\r\ntwo\r\nthree\r\n", "both.txt": "one\r\ntwo\nthree\r\n", "no-end.txt": "one\ntwo", "named.sh": "echo one\necho two\n", "named.bat": "echo one\necho two\n",
				"new-unix.txt": "new\nand unix\n", "new-windows.txt": "new\r\nand windows\r\n",
			}
			const all = Object.keys(texts)
			w.git("config", "core.autocrlf", "true")
			w.write(".gitattributes", "*.sh text eol=lf\n*.bat text eol=crlf\n")
			for (const name of all.slice(0, 6)) w.write(name, texts[name])
			// As the user's own git does it, which turns them.
			const own = (...args) => execFileSync("git", args, { cwd: w.project, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] })
			own("add", ".")
			own("-c", "user.name=Made Up", "-c", "user.email=made-up@example.invalid", "commit", "-qm", "Line ends")
			// These two as git writes them, with other line ends than its own.
			const out = ["checked-out.txt", "checked-out.bat"]
			for (const name of out) w.write(name, "a\nb\n")
			own("add", ".")
			for (const name of out) rmSync(join(w.project, name))
			own("checkout", "--", ...out)
			for (const name of out) texts[name] = w.read(name)
			w.check("Git turns line ends here", texts["checked-out.txt"] === "a\r\nb\r\n", texts["checked-out.txt"])
			for (const name of all.slice(6)) w.write(name, texts[name])
			const status = own("status", "--porcelain")

			const names = Object.keys(texts)
			w.write("spoil.js", `const fs = require("node:fs")\nfor (const name of ${JSON.stringify(names)}) name.startsWith("no") || name.startsWith("new-u") ? fs.rmSync(name) : fs.writeFileSync(name, "spoiled\\r\\n")\n`)
			await h.begin()
			await h.bypass()
			w.server.script("Say it first", { say: "Said." })
			await h.say("Say it first")
			await h.sees("Said.")
			await h.rests()
			const words = "Edit two and spoil all"
			w.server.script(words, [{ calls: [read("unix.txt"), read("windows.txt")] }, { calls: [edit("unix.txt", "two", "2"), edit("windows.txt", "two", "2")] }, { calls: [run("node spoil.js")] }, { say: "All spoiled." }])
			await h.say(words)
			await until("the end, or a question", () => h.items.some(({ ask, text }) => ask || text === "All spoiled."), 20_000)
			if (h.items.some(({ ask }) => ask)) await h.allow()
			await h.sees("All spoiled.")
			await h.rests()
			const spoiled = files(w, names)
			w.check("All are others now", names.every((name) => spoiled[name] !== texts[name]), spoiled)
			for (const time of ["", ", once more"]) {
				await h.back(h.items.find(({ text }) => text === words), "Restore the files")
				same(w, `Restored${time}: each has its very bytes`, texts)
				await h.undo()
				same(w, `Undone${time}: they are as the turn left them`, spoiled)
			}
			await h.back(h.items.find(({ text }) => text === words), "Restore both")
			same(w, "Restored for good: each has its very bytes", texts)
			w.check("For the user's git nothing has changed", own("status", "--porcelain").replace("?? spoil.js\n", "") === status, own("status", "--porcelain"))
			await h.picture(w.shot("restored"))
		},
		last: { gaps: 3 },
	},

	"back-in-the-terminal": {
		about: "The same with /undo and /redo in the terminal", needs: ["tools"], page: true,
		async run(w, h) {
			const { before, all } = await together(w, h)
			const { session } = h
			// After a turn it writes down what a command changed. Cut off before that, nobody could say whose it is.
			const turns = () => JSON.parse(readFileSync(join(w.data, "checkpoints", session, "state.json"), "utf8")).turns
			await until("the files after the last turn are written down", () => turns().at(-1).to)
			await w.kill()
			const terminal = open(w, session)
			try {
				await terminal.sees("Two lines now.")
				await terminal.enter("/undo")
				await terminal.sees("Back to before")
				await terminal.enter("Write a note")
				await terminal.sees("Files and chat")
				await terminal.enter()
				await terminal.sees("/redo takes this back")
				same(w, "/undo: the session's own files are as before it", pick(before, OWN))
				same(w, "/undo: what the others changed stays", pick(all, OTHERS))
				await w.comes("/undo: the terminal names what stays of its own", () => isNamed(/Left as [^]*?(?=\/redo)/.exec(terminal.since("Files and chat"))?.[0] ?? ""), 3000)
				const theirs = await goOn(w)
				terminal.type("\x7f".repeat(FIRST.length))
				await terminal.enter("/redo")
				await until("the note again", () => w.read("note.txt")).catch(() => {})
				await wait(300)
				same(w, "/redo: the session's files are there again", pick(all, OWN))
				same(w, "/redo: no later work is lost", theirs)
				await terminal.enter("/quit")
				w.check("It ends well", (await terminal.over) === 0, terminal.text().slice(-500))
			} finally {
				terminal.end()
			}
		},
	},
}

/** Arbor in a terminal that is only two pipes: a few words before it starts say that they are one. Without a session it begins a new one. */
export function open(w, session) {
	const such = "Object.assign(process.stdin, { isTTY: true, setRawMode() {} }); Object.assign(process.stdout, { isTTY: true, columns: 120, rows: 40 })"
	const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(such)}`, w.built.command[0], ...(session ? ["-r", session] : [])],
		{ cwd: w.project, env: { ...w.env(), TERM: "xterm" }, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })
	let all = ""
	for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => (all += text))
	const text = () => all.replace(/\x1b\[[\d;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g, "")
	let seen = 0
	return {
		text, over: new Promise((done) => child.once("exit", done)),
		end: () => child.exitCode === null && child.kill(),
		since: (words) => text().slice(text().lastIndexOf(words)),
		type: (keys) => void child.stdin.write(keys),
		async enter(words = "") {
			if (words) child.stdin.write(words), await wait(150)
			seen = text().length
			child.stdin.write("\r")
		},
		/** After the last Enter. */
		sees: (words) => until(`"${words}" in the terminal`, () => text().slice(seen).includes(words))
			.catch((error) => { throw new Error(`${error.message}; it ends with: ${text().slice(-600)}`) }),
	}
}
