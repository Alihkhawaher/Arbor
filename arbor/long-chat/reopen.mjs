// Reopen the made-up long session that long-chat.mjs left, in a real VS Code apart from the user's, and time it:
// from the click in the Sessions list to the last words on screen, then scrolling up (wheel) and a jump to the top.
// Run: node arbor/long-chat/reopen.mjs <vsix|-> <label> <from-label>
//   "-" keeps the extension already installed in run-<label> (for trying a patched bundle).
import { spawnSync } from "node:child_process"
import * as fs from "node:fs"
import { createRequire } from "node:module"
import * as path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "../..")
const OUT = path.join(ROOT, ".tools/long-chat") // ignored by git: profiles, logs, screenshots
fs.mkdirSync(OUT, { recursive: true })
const VSIX = process.argv[2]
const LABEL = process.argv[3] ?? "reopen"
const FROM = process.argv[4] ?? "after"
const { _electron } = createRequire(path.join(ROOT, "apps/vscode/package.json"))("playwright")
const CODE_DIR = "C:/Program Files/Microsoft VS Code"
const RUN = path.join(OUT, `run-${LABEL}`)
const SOURCE = path.join(OUT, `run-${FROM}`)
const dirs = Object.fromEntries(["user", "extensions", "cline", "project"].map((name) => [name, path.join(RUN, name)]))
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (what, test, ms = 15_000) => {
	const end = Date.now() + ms
	for (;;) {
		const value = await test().catch(() => undefined)
		if (value) return value
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
		await wait(100)
	}
}
const logFile = path.join(OUT, `${LABEL}.log`)
const log = (...parts) => {
	const line = parts.join(" ")
	console.log(line)
	fs.appendFileSync(logFile, `${line}\n`)
}
fs.writeFileSync(logFile, "")

if (VSIX !== "-") {
	fs.rmSync(RUN, { recursive: true, force: true })
	for (const name of ["user", "cline", "project"]) fs.cpSync(path.join(SOURCE, name), dirs[name], { recursive: true })
	fs.mkdirSync(dirs.extensions, { recursive: true })
	fs.writeFileSync(path.join(dirs.cline, "data/settings/trusted-workspaces.json"), JSON.stringify({ trustedWorkspaces: [dirs.project] }))
}
const env = { ...process.env, CLINE_DIR: dirs.cline, CLINE_DATA_DIR: path.join(dirs.cline, "data") }
for (const name of Object.keys(env)) {
	if (/^(ELECTRON_|VSCODE_|CLAUDE|ANTHROPIC)/.test(name)) delete env[name]
}
const profile = [`--user-data-dir=${dirs.user}`, `--extensions-dir=${dirs.extensions}`]
if (VSIX !== "-") {
	const installed = spawnSync("cmd.exe", ["/c", path.join(CODE_DIR, "bin/code.cmd"), "--install-extension", path.resolve(VSIX), ...profile], { env, encoding: "utf8", windowsHide: true })
	log("install:", installed.stdout.trim().split("\n").at(-1), installed.status)
}

const PROBE = `(() => {
	if (window.__probe) return
	const p = { longTasks: 0, longMs: 0, slowFrames: 0, worstFrame: 0, frames: 0 }
	window.__probe = p
	new PerformanceObserver((list) => { for (const e of list.getEntries()) { p.longTasks++; p.longMs += e.duration } }).observe({ type: "longtask", buffered: false })
	let last = performance.now()
	const frame = (t) => { const gap = t - last; last = t; p.frames++; if (gap > 50) p.slowFrames++; if (gap > p.worstFrame) p.worstFrame = gap; requestAnimationFrame(frame) }
	requestAnimationFrame(frame)
})()`
const read = (frame) => frame.evaluate(() => { const p = window.__probe; const copy = { ...p }; for (const k of Object.keys(p)) p[k] = 0; return copy })
const show = (p) => `long tasks ${p.longTasks} (${p.longMs.toFixed(0)} ms), slow frames ${p.slowFrames}, worst frame ${p.worstFrame.toFixed(0)} ms`

let app
let page
try {
	app = await _electron.launch({ executablePath: path.join(CODE_DIR, "Code.exe"), env, args: [...profile, "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes", "--disable-updates", "--disable-crash-reporter", dirs.project] })
	page = await app.firstWindow()
	await page.setViewportSize({ width: 1500, height: 950 }).catch(() => {})
	await page.locator(".monaco-workbench").waitFor({ timeout: 60_000 })
	await page.locator('.activitybar a[aria-label*="Arbor"]').first().click()
	const item = await until("the saved session in the list", async () => {
		const found = page.locator(".sidebar").getByText("Made-up long task", { exact: false }).first()
		return (await found.isVisible()) ? found : undefined
	}, 60_000)
	await wait(2000)
	const t0 = Date.now()
	await item.click()
	const chat = await until("the chat page", async () => {
		for (const frame of page.frames()) {
			if (await frame.locator('[data-testid="chat-input"]').isVisible().catch(() => false)) return frame
		}
	}, 60_000)
	await chat.evaluate(PROBE)
	await until("the last words", async () => ((await chat.locator("body").innerText()).includes("word299") ? true : undefined), 120_000)
	const opened = Date.now() - t0
	await wait(1500)
	const rows = await chat.locator("[data-message-ts]").count()
	log(`opened in ${opened} ms (to the last words on screen); rows mounted ${rows}; after it: ${show(await read(chat))}`)
	log(`distance from the bottom after opening: ${await chat.locator(".scrollable").first().evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))} px`)

	// Jump to the top straight from the bottom, then back down.
	const tj = Date.now()
	await chat.locator('.scrollable').first().evaluate((el) => el.scrollTo({ top: 0 }))
	await wait(1500)
	log(`jump to the top from the bottom: ${Date.now() - tj} ms; rows mounted ${await chat.locator('[data-message-ts]').count()}; ${show(await read(chat))}`)
	await chat.locator('.scrollable').first().evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
	await wait(3000)
	await chat.locator('.scrollable').first().evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
	await wait(1500)
	await read(chat)
	log(`distance from the bottom after scrolling back down: ${await chat.locator(".scrollable").first().evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))} px`)

	// Scroll up by hand: 40 wheel turns over the chat.
	const box = await chat.locator(".scrollable").first().boundingBox()
	const frameBox = await page.locator("iframe.webview").last().boundingBox().catch(() => null)
	const x = (frameBox?.x ?? 0) + (box?.x ?? 0) + (box?.width ?? 400) / 2
	const y = (frameBox?.y ?? 0) + (box?.y ?? 0) + (box?.height ?? 400) / 2
	await page.mouse.move(x, y)
	const t1 = Date.now()
	for (let i = 0; i < 40; i++) {
		await page.mouse.wheel(0, -600)
		await wait(50)
	}
	await wait(1500)
	log(`40 wheel turns up in ${Date.now() - t1} ms: rows mounted ${await chat.locator("[data-message-ts]").count()}; ${show(await read(chat))}`)

	// Jump to the top, from part way up.
	const t2 = Date.now()
	await chat.locator(".scrollable").first().evaluate((el) => el.scrollTo({ top: 0 }))
	await wait(1500)
	log(`jump to the top: ${Date.now() - t2} ms; rows mounted ${await chat.locator("[data-message-ts]").count()}; ${show(await read(chat))}`)
	const top = await chat.locator("body").innerText()
	log(`the task's first words on screen: ${top.includes("Made-up long task")}`)
	await page.screenshot({ path: path.join(OUT, `${LABEL}-top.png`) }).catch(() => {})
} catch (error) {
	log("FAILED:", error.message.split("\n")[0])
	await page?.screenshot({ path: path.join(OUT, `${LABEL}-failed.png`) }).catch(() => {})
} finally {
	await app?.close().catch(() => {})
}
