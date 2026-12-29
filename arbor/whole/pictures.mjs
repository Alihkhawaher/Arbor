/**
 * The README's pictures, from the package in the installed VS Code: made-up sessions of a made-up hat shop, that a made-up model works on.
 * Nobody sees its window, as in all these try-outs: node arbor/whole/pictures.mjs <new.vsix> [name ...] [--hold file] [--size 1400x1050] [--larger 1.3] [--light]
 * They come into `.tools/whole/readme`. Before each one all that is in sight is read, and there is none when a path or a name of this
 * computer stands there. Somebody still has to look at each before it goes anywhere.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { hostname, userInfo } from "node:os"
import { dirname, extname, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { act, browse, edit, picture, read, run, speech, start } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { Hand, WORDS } from "./hand.mjs"
import { Devtools, until, wait } from "./page.mjs"
import { sound } from "./server.mjs"
import { build, bundle, OUT, World } from "./world.mjs"

const { values: options, positionals: [vsix, ...names] } = parseArgs({ allowPositionals: true, options: { hold: { type: "string" }, code: { type: "string" }, size: { type: "string", default: "1400x1050" }, larger: { type: "string", default: "1.3" }, light: { type: "boolean" } } })
if (!vsix) throw new Error("Which package? node arbor/whole/pictures.mjs <file.vsix>")
while (options.hold && existsSync(options.hold)) await wait(5000)

/** The pictures' size, and how much larger than usual everything in them is: they are read on a phone too. */
const [WIDTH, HEIGHT, LARGER] = [...options.size.split("x"), options.larger].map(Number)
const FOLDER = join(OUT, "readme")
const wanted = (name) => !names.length || names.includes(name)
const HOUR = 3_600_000

const HAT = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="400" viewBox="0 100 768 400">
<defs>
<linearGradient id="sky" x2="0" y2="1"><stop stop-color="#f6d9a8"/><stop offset="1" stop-color="#e79a5b"/></linearGradient>
<linearGradient id="felt" x2="1" y2="1"><stop stop-color="#8c3b2a"/><stop offset="1" stop-color="#5a2119"/></linearGradient>
<g id="leaf"><path d="M0 0C14-20 40-20 52 0 40 20 14 20 0 0Z"/><path d="M4 0H46" stroke="#0003" stroke-width="2"/></g>
</defs>
<rect width="768" height="576" fill="url(#sky)"/><circle cx="600" cy="186" r="62" fill="#fbeccb"/>
<path d="M0 400Q190 330 390 392T768 372V576H0Z" fill="#b4632f"/><path d="M0 452Q230 396 440 446T768 430V576H0Z" fill="#8a4524"/>
<ellipse cx="384" cy="452" rx="262" ry="30" fill="#0003"/>
<path d="M120 420Q384 508 648 420 610 372 520 382H248Q158 372 120 420Z" fill="url(#felt)"/>
<path d="M246 396Q232 214 306 196 352 188 384 214 416 188 462 196 536 214 522 396 384 440 246 396Z" fill="url(#felt)"/>
<path d="M243 352Q384 396 525 352L522 396Q384 440 246 396Z" fill="#e8b04a"/>
<g transform="translate(470 372) rotate(-52)" fill="#d9682b"><use href="#leaf"/></g><g transform="translate(476 378) rotate(-14)" fill="#c23f24"><use href="#leaf"/></g>
<g fill="#d9682b"><use href="#leaf" transform="translate(90 190) rotate(28)"/><use href="#leaf" transform="translate(640 300) rotate(-34)"/></g>
<g fill="#c23f24"><use href="#leaf" transform="translate(196 130) rotate(64)"/><use href="#leaf" transform="translate(54 300) rotate(-20)"/></g>
</svg>`

/** What the hat of the made-up model looks like, as a file. */
async function drawn() {
	const devtools = await Devtools.start(join(w.folder, "edge"))
	try {
		const page = await devtools.page(`data:text/html,${encodeURIComponent(`<body style="margin:0">${HAT}<i style="font-size:0">.</i>`)}`, { width: 768, height: 400 })
		const file = join(w.folder, "hat.png")
		await page.picture(file)
		return readFileSync(file)
	} finally {
		await devtools.end()
	}
}

/** The shop, as a program for building pages would serve it. */
async function serve(folder) {
	const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript" }
	const http = createServer(({ url }, response) => {
		const file = join(folder, url === "/" ? "index.html" : url.slice(1))
		if (!types[extname(file)] || !existsSync(file)) return void response.writeHead(404).end()
		response.writeHead(200, { "Content-Type": types[extname(file)], "Cache-Control": "no-store" }).end(readFileSync(file))
	})
	for (const port of [3000, 5173, 4321]) {
		if (await new Promise((done) => http.once("error", () => done(false)).listen(port, "127.0.0.1", () => done(true)))) return { http, address: `http://localhost:${port}` }
	}
	throw new Error("No port for the shop is free.")
}

mkdirSync(FOLDER, { recursive: true })
const built = await build(resolve(import.meta.dirname, "../../src"))
const { EXAMPLE } = await import(`file://${bundle("example", `export { EXAMPLE } from "@/engine/example"`, built.source)}`)
const w = new World("readme", built, { server: { key: "made-up-key-1123" } })
w.project = join(w.folder, "hat-shop")
await w.make({ start: false })
const { server } = w
const code = new Code(w, {
	exe: options.code,
	settings: {
		"window.zoomLevel": Math.log(LARGER) / Math.log(1.2), "window.newWindowDimensions": "inherit", "window.commandCenter": false, "workbench.layoutControl.enabled": false,
		"workbench.statusBar.visible": false, "window.menuBarVisibility": "compact", "workbench.colorTheme": `Default ${options.light ? "Light" : "Dark"} Modern`, "workbench.tips.enabled": false, "git.enabled": false,
	},
})
let shop
let failed = 0

/** Arbor's pages that are in sight: the tabs', and the side bar's. */
const pages = async () => [...await Promise.all((await code.inSight()).map((id) => code.pageOf(id))), await code.side()].filter((page) => page?.window)
/** All that can be read in the window and in the pages in it. */
async function inSight() {
	const read = `[document.title, document.body.innerText, ...[...document.querySelectorAll("input,textarea")].filter((one) => one.checkVisibility() && one.type !== "password").map((one) => one.value)].join("\\n")`
	const texts = [await code.window.run(read)]
	for (const page of await pages()) texts.push(await page.run(read))
	return texts.join("\n")
}

/** One picture, when nothing in sight is this computer's. */
async function shot(name) {
	// The mouse out of the way, so that no tip is open, and no message in the corner.
	if (await code.told()) await code.command("Notifications: Clear All Notifications")
	for (const page of await pages()) {
		// A page doesn't hear that the mouse has left it: it goes to an empty place of it first.
		const { x, y } = await page.shift({ x: 4, y: 4 })
		await code.window.input("Mouse", { type: "mouseMoved", x, y, button: "none" })
	}
	await code.window.input("Mouse", { type: "mouseMoved", x: 1, y: 1, button: "none" })
	await wait(1200)
	const theirs = [userInfo().username, hostname(), "\\.tools", "worktree", "\\bcline", "\\b[A-Z]:[\\\\/]", "/Users/", "AppData"]
	const clean = async () => {
		const text = await inSight()
		const found = theirs.map((one) => new RegExp(one, "i").exec(text)).filter(Boolean)
		must(!found.length, `${name}: in sight is ${found.map(({ index }) => JSON.stringify(text.slice(Math.max(0, index - 40), index + 40))).join(", ")}`)
	}
	await clean()
	must(!(await code.told()), `${name}: a message is open`)
	const file = join(FOLDER, `${name}.png`)
	await code.window.picture(file)
	// Something may have opened meanwhile, such as a tip.
	await clean().catch((error) => { rmSync(file); throw error })
	const bytes = readFileSync(file)
	console.log(`✓ ${name}.png, ${bytes.readUInt32BE(16)} by ${bytes.readUInt32BE(20)}, ${Math.round(statSync(file).size / 1024)} KB`)
}
const make = async (name, work) => {
	if (!wanted(name)) return
	await Promise.resolve().then(work).then(() => shot(name)).catch(async (error) => {
		failed++
		console.log(`✗ ${name}: ${error.message}`)
		await code.window.picture(join(OUT, "pictures", `readme-${name}.png`)).catch(() => {})
	})
}
const row = (name) => code.press(name)
/** Pulls the side bar's edge until it is so wide. */
const widen = async (width) => {
	const { left, right, y } = await code.window.run(`(() => { const box = document.querySelector(".part.sidebar").getBoundingClientRect(); return { left: box.left, right: box.right, y: box.top + box.height / 2 } })()`)
	for (const [type, x] of [["mouseMoved", right], ["mousePressed", right], ["mouseMoved", right + 5], ["mouseMoved", left + width], ["mouseReleased", left + width]]) {
		await code.window.input("Mouse", { type, x, y, button: x === right && type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 })
		await wait(100)
	}
}
const only = () => code.command("View: Close All Editors")
const sideBar = async (wants) => {
	const is = () => code.window.run(`(document.querySelector(".part.sidebar")?.getBoundingClientRect().width ?? 0) > 50`)
	for (let tries = 0; (await is()) !== wants && tries < 3; tries++) {
		await code.command("View: Toggle Primary Side Bar Visibility")
		await until("the side bar", async () => (await is()) === wants, 3000).catch(() => {})
	}
	must((await is()) === wants, "the side bar")
}
const CART = "cart.total + button.dataset.price"
const AUTUMN = `<h2>Autumn</h2>\n\t<p>Felt, wool and warm colours.</p>`

/** The sessions that are there already, each with its age. */
async function past() {
	const { backend } = w.program
	const project = await backend.saveProject({ id: "", name: "Hat shop", folder: w.project })
	const large = { ...w.provider.model, model: "birch-large" }
	const ages = {}
	const session = async (title, hours, said, turns, more = {}) => {
		server.script(said, turns)
		const hand = new Hand(w)
		w.hands.push(hand)
		await hand.begin({ project: project.id, title, ...more })
		await hand.say(said)
		for (;;) {
			await until("an answer or a question", async () => hand.items.some(({ ask }) => ask) || ["idle", "failed"].includes((await hand.info()).state))
			if (!hand.items.some(({ ask }) => ask)) break
			await hand.allow({ again: hand.items.find(({ ask }) => ask).ask.again !== null })
		}
		must((await hand.info()).state === "idle", hand.end())
		ages[hand.session] = hours
		return hand.session
	}
	await session("Winter names", 80, "Give me five names for winter hats", { say: "Drift, Hearth, Pine, Snowline and Lantern." }, { project: null, folder: w.project })
	await session("Which felt?", 26, "Which felt keeps its shape in the rain?", { say: "Fur felt. Wool felt gets soft when it is wet." }, { project: null, folder: w.project })
	await session("Translate it", 3, "Translate the shop into Spanish", { say: "The page is there in Spanish too." })
	const review = "The cart in shop/app.js added the price as a text. It is made a number now, and a call of tellTheShop, which nothing defines, is gone. Is that right?"
	const verdict = "The change is right. `Number(…)` makes the sum a number, and nothing else uses `tellTheShop`."
	server.script(review, { say: verdict })
	await session("Mend the cart", 0.2, "The cart shows an error when I add a hat. Mend it, and let the large model look at your change.", [
		{ calls: [read("shop/app.js")] },
		{ say: "The price of a button is a text, so 0 and \"12.50\" become \"012.50\".", calls: [edit("shop/app.js", CART, "cart.total + Number(button.dataset.price)")] },
		{ calls: [edit("shop/app.js", "\ttellTheShop(cart)\n", "")] },
		{ calls: [start(review, { title: "Look at the change", model: `${large.provider}/${large.model}` })] },
		{ say: "I go on when its report is here." },
		{ say: "The cart is mended, and the large model found the change right." },
	])
	// After it: a session counts all that changes in its folder from its beginning on.
	await session("Autumn hat", 1, "Draw a picture for the autumn page: a felt hat with leaves. And read out its line.", [
		{ calls: [picture("A dark red felt hat with autumn leaves in its band, hills behind it")] },
		{ calls: [speech("Autumn at the hat shop: felt, wool and warm colours.")] },
		{ say: "Both are in `media`. Shall I put the picture on the autumn page?" },
	])
	return { project, ages }
}

/** Gives the sessions their ages, while no Arbor runs. */
function age(ages) {
	const file = join(w.data, "sessions/list.jsonl")
	const lines = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line))
	for (const { kept } of lines) {
		const hours = kept && (ages[kept.id] ?? ages[kept.parent])
		if (hours) kept.updated -= hours * HOUR, kept.created -= hours * HOUR
	}
	writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""))
}

try {
	code.apart()
	await code.standIn()
	for (const [file, text] of Object.entries(EXAMPLE.files)) if (file.startsWith("shop/")) w.write(file, text)
	w.write(".gitignore", "media/\n")
	w.git("add", ".")
	w.git("-c", "user.name=Made Up", "-c", "user.email=made-up@example.invalid", "commit", "-qm", "The hat shop")
	w.git("remote", "add", "origin", "https://git.example.com/hat-shop/shop.git")
	shop = await serve(join(w.project, "shop"))
	server.drawn = await drawn()
	server.spoken = sound(6)

	await w.start()
	w.provider = await w.addProvider({ name: "Home server", key: server.key })
	const { project, ages } = await past()
	const waiting = {}
	for (const title of ["Autumn page", "Put it online"]) waiting[title] = (await w.program.backend.create({ project: project.id, title })).id
	for (const [name, value, label] of [["shop/payments", "made-up-secret-1", "Takes the payments"], ["shop/mail", "made-up-secret-2", "Sends the orders"], ["wool-supplier/key", "made-up-secret-3", "Asks the supplier for prices"]]) await w.program.vault.add({ name, label, kind: "key", fields: { value } })
	await w.kill()
	w.hands.length = 0
	age(ages)

	// The size is what VS Code remembers of the window before, in points of the screen.
	code.install(vsix)
	const state = join(code.profile, "User/globalStorage/storage.json")
	const kept = JSON.parse(readFileSync(state, "utf8"))
	const scale = 1.25
	kept.windowsState = { lastActiveWindow: { uiState: { mode: 1, x: 40, y: 40, width: Math.round(WIDTH / scale), height: Math.round(HEIGHT / scale) } }, openedWindows: [] }
	mkdirSync(dirname(state), { recursive: true })
	writeFileSync(state, JSON.stringify(kept))
	await code.start(w.project)
	console.log("The window:", await code.window.run("[outerWidth, outerHeight, innerWidth, innerHeight, devicePixelRatio].join(' ')"))
	await code.bar()
	await until("the sessions", async () => (await code.rows()).some((one) => one.includes("Autumn page")), 30_000)

	// One waits for the user, and one works: its answer stays in the middle until it is let go.
	server.script("Put the shop online", [{ calls: [run("node test.js && git push origin main")] }, { say: "Then it stays as it is." }])
	server.script("Write a page for the autumn hats", [
		{ calls: [read("shop/index.html")] },
		{ calls: [edit("shop/index.html", "<h1>Made-up hat shop</h1>", `<h1>Made-up hat shop</h1>\n\t${AUTUMN}`)] },
		{ say: "The new part stands at the top of the page. Next I write a line for each of the three hats and look at the page in the browser, wide and narrow.", hold: "say" },
	])
	await row("Put it online")
	const online = await code.tab()
	await online.fill(WORDS.message, "Put the shop online")
	await online.key("Enter")
	await online.sees("Run this command?")
	await make("question", () => sideBar(false))
	await sideBar(true)
	await widen(272)
	await make("sub-sessions", async () => {
		await only()
		await code.group("Mend the cart")
		await row("Mend the cart")
		await code.shows("found the change right.")
	})
	await make("media", async () => {
		await only()
		await row("Autumn hat")
		await sideBar(false)
		const page = await code.shows("Shall I put the picture")
		await until("the picture", () => page.run(`[...document.querySelectorAll(".media img")].some((one) => one.naturalWidth > 100)`))
	})
	await sideBar(true)
	await only()
	await row("Autumn page")
	const autumn = await code.tab()
	const before = "What does an autumn page need?"
	server.script(before, [{ say: "A warm line at the top, the three hats with their prices, and one picture. The cart can stay as it is." }])
	await autumn.fill(WORDS.message, before)
	await autumn.click("button", /^Send/)
	await autumn.sees("The cart can stay as it is.")
	await until("its end", async () => !(await autumn.has("button", /^Stop/)))
	await autumn.fill(WORDS.message, "Write a page for the autumn hats")
	// The row that was pressed may still have the keyboard.
	await autumn.click("button", /^Send/)
	await autumn.sees("Change this?")
	for (let tries = 0; !server.holding() && tries < 4; tries++) await wait(700), await autumn.click("button", WORDS.allow, { most: 1000 }).catch(() => {})
	await until("the held answer", () => server.holding())
	await make("sessions", async () => {
		await code.group("Mend the cart")
		await autumn.click("[role=list][aria-label=Session]")
	})
	server.release()
	await autumn.sees("wide and narrow.")

	await make("browser", async () => {
		w.git("checkout", "shop/index.html")
		await only()
		await row("Mend the cart")
		const page = await code.shows("found the change right.")
		server.script("Show me in the browser that it works", [
			{ calls: [browse(shop.address)] }, { calls: [act({ action: "click", target: "1" })] }, { calls: [act({ action: "click", target: "2" })] },
			{ say: "The cart shows **2 hats, 21.50**: 12.50 and 9.00. No error came." },
		])
		await page.fill(WORDS.message, "Show me in the browser that it works")
		await page.key("Enter")
		await page.sees("No error came.", 60_000)
		await sideBar(false)
		await code.command("Arbor: Browser")
		await code.shows("Used by")
		await code.window.key("Control+Alt+ArrowRight")
		await until("the shop's picture", async () => (await code.shows("Used by")).run("(document.querySelector('.stage img')?.naturalWidth ?? 0) > 100"))
		await wait(1500)
	})
	await sideBar(true)
	await make("vault", async () => {
		await only()
		await code.command("Arbor: Vault")
		const page = await code.shows("Takes the payments")
		await sideBar(false)
		await page.click("[role=listitem], .row", /Takes the payments/)
		await page.fill("Value", "made-up-secret-4")
	})
	must(!server.complaints.length, server.complaints)
} catch (error) {
	failed++
	console.log(`✗ ${error.stack}`)
	await code.window?.picture(join(OUT, "pictures", "readme-failed.png")).catch(() => {})
} finally {
	await code.quit().catch(() => code.end())
	await w.end()
	shop?.http.close()
	shop?.http.closeAllConnections()
}
console.log(failed ? `${failed} failed` : `All in ${FOLDER}`)
process.exit(failed ? 1 : 0)
