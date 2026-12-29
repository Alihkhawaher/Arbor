/**
 * Arbor's browser, started afresh again and again in VS Code: a page may never stay without its picture. Every release goes through it.
 *   node arbor/whole/browser.mjs <arbor.vsix> [starts, else 60]
 * It writes the seconds until something was drawn, or BLACK, and ends with 1 when one stayed so. It comes in bunches, with how busy the computer is: a clean run beside
 * one of the version before, at the same time, says more than one alone.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { Code } from "./code.mjs"
import { until, wait } from "./page.mjs"
import { stepsIn } from "./steps.mjs"
import { OUT, World } from "./world.mjs"

const [vsix, starts = "60"] = process.argv.slice(2)
const SHOTS = join(OUT, "pictures/browser")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const w = await new World("browser", {}, { server: { key: "made-up-key-1123" } }).make({ start: false })
const code = new Code(w)
const me = stepsIn({ w, code, shot: async () => {} })
/** What the live picture is: something is drawn when it isn't of one colour alone. */
const PICTURE = `(() => {
	const img = document.querySelector(".stage img"); if (!img?.naturalWidth) return "none"
	const canvas = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight }), on = canvas.getContext("2d")
	on.drawImage(img, 0, 0); const { data } = on.getImageData(0, 0, canvas.width, canvas.height)
	for (let n = 4; n < data.length; n += 4) if (Math.abs(data[n] - data[0]) > 60) return "drawn"
	return "one colour" })()`
/** Ends the browser of this made-up home, and no other: so the next page begins with a start of it. */
const endBrowser = () => execFileSync("powershell.exe", ["-NoProfile", "-Command",
	`Get-CimInstance Win32_Process -Filter "Name='msedge.exe' or Name='chrome.exe'" | Where-Object { $_.CommandLine -match 'whole.run.browser.home' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], { windowsHide: true })

let black = 0, done = 0, broke = ""
try {
	await code.standIn()
	code.install(resolve(vsix))
	await code.start(w.project)
	await code.bar()
	for (; done < Number(starts); done++) {
		const page = await me.opened("Arbor: Browser", (one) => one.has("textbox", "Address"))
		const begun = Date.now()
		await page.fill("Address", `${w.server.origin}/site`)
		await page.key("Enter")
		const drawn = await until("the picture", async () => (await page.run(PICTURE)) === "drawn", 10_000).catch(() => false)
		if (drawn) process.stdout.write(`${((Date.now() - begun) / 1000).toFixed(1)} `)
		else {
			black++
			await code.window.picture(join(SHOTS, `black-${done + 1}.png`))
			process.stdout.write(`\n#${done + 1} BLACK: ${await page.run(PICTURE)}; there are ${(await page.names("button")).join(" | ")}\n`)
		}
		await page.click("button", "Close this page")
		await wait(300)
		await code.command("View: Close All Editors")
		await wait(300)
		endBrowser()
		await wait(500)
	}
} catch (error) {
	broke = error.message
}
await code.quit().catch(() => {})
console.log(`\n${black} of ${done} black${broke ? `; it broke off: ${broke}` : ""}${code.front ? "; a window came in front" : ""}`)
process.exit(black || broke || !done || code.front ? 1 : 0)
