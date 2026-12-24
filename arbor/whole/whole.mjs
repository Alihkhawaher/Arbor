/**
 * The whole program tried as a user has it, with a made-up model server and a made-up home: `arbor/whole/README.md`.
 * node arbor/whole/whole.mjs [names of scenarios...] [--bare] [--side 4] [--source folder] [--hold file] [--list]
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { Devtools, wait } from "./page.mjs"
import around from "./scenarios/around.mjs"
import back from "./scenarios/back.mjs"
import chat from "./scenarios/chat.mjs"
import hard from "./scenarios/hard.mjs"
import hooks from "./scenarios/hooks.mjs"
import moved from "./scenarios/moved.mjs"
import schedules from "./scenarios/schedules.mjs"
import { build, OUT, started, World } from "./world.mjs"

const SCENARIOS = { ...chat, ...back, ...around, ...hard, ...hooks, ...schedules, ...moved }
const LONGEST = 240_000
const { values: options, positionals: names } = parseArgs({
	allowPositionals: true,
	options: { bare: { type: "boolean" }, list: { type: "boolean" }, hold: { type: "string" }, side: { type: "string", default: "4" }, source: { type: "string", default: resolve(import.meta.dirname, "../../src") } },
})
const unknown = names.filter((name) => !SCENARIOS[name])
if (unknown.length || options.list) {
	if (unknown.length) console.error(`There is no ${unknown.join(", ")}. There are:`)
	for (const [name, { about }] of Object.entries(SCENARIOS)) console.log(`${name.padEnd(16)} ${about}`)
	process.exit(unknown.length ? 2 : 0)
}

/** Others work on this computer too. While the file `--hold` names is there, nothing new is begun. */
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
const held = () => !!options.hold && existsSync(options.hold)
async function quiet() {
	if (held()) console.log("Waits: the computer is needed for something else")
	while (held()) await wait(5000)
}
await quiet()
mkdirSync(OUT, { recursive: true })
const begun = Date.now()
const built = await build(resolve(options.source), options.bare)
/** Of this run alone: another one may be going on. */
const profile = join(OUT, `edge-${process.pid}`)
const edge = options.bare ? null : await Devtools.start(profile)
console.log(`Built in ${Date.now() - begun} ms, with: ${built.parts.join(", ")}${options.bare ? "; without a page" : ""}`)

const results = []
async function play(name) {
	const scenario = SCENARIOS[name]
	const missing = [...(scenario.needs ?? []), "engine", "models"].filter((part) => !built.parts.includes(part) && !(part.endsWith(".ts") && existsSync(join(built.source, part))))
	const why = missing.length ? `src/${missing[0]} isn't there yet` : (scenario.page || scenario.web) && !edge ? "it needs the page" : ""
	if (why) return void results.push({ name, why })
	await quiet()
	const from = Date.now()
	const world = new World(name, built, { edge, server: scenario.server })
	const { checks } = world
	const all = (async () => {
		await world.make({ start: !scenario.fresh })
		const hand = scenario.fresh || scenario.web ? null : await world.hand()
		await scenario.run(world, hand)
		await hand?.picture(join(OUT, "pictures", `${name}.png`))
		await scenario.after?.(world)
		world.last(scenario.last)
	})()
	const late = wait(LONGEST).then(() => { throw new Error(`Not over after ${LONGEST / 1000} s`) })
	await Promise.race([all, late]).catch(async (error) => {
		checks.push({ what: "It came to its end", ok: false, detail: `${error.stack?.split("\n").filter((line) => !/node:/.test(line)).slice(0, 5).join("\n")}\n${world.said?.slice(-1000) ?? ""}` })
		await world.hands[0]?.picture(join(OUT, "pictures", `${name}.png`)).catch(() => {})
	})
	await world.end().catch((error) => checks.push({ what: "It could be ended", ok: false, detail: error.message }))
	results.push({ name, checks, times: world.times, took: Date.now() - from })
	const wrong = checks.filter(({ ok }) => !ok)
	console.log(`${wrong.length ? "✗" : "✓"} ${name}: ${checks.length - wrong.length} of ${checks.length}, ${((Date.now() - from) / 1000).toFixed(1)} s`)
	for (const { what, detail } of wrong) console.log(`    ✗ ${what}${detail ? `\n        ${detail.replaceAll("\n", "\n        ")}` : ""}`)
	for (const { what, value, most } of world.times) console.log(`    ${value > most ? "slow" : "time"} ${what}: ${value.toFixed(1)} (at most ${most})`)
}

const wanted = names.length ? names : Object.keys(SCENARIOS)
const beside = wanted.filter((name) => !SCENARIOS[name].alone)
await Promise.all(Array.from({ length: Number(options.side) }, async () => {
	while (beside.length) await play(beside.shift())
}))
for (const name of wanted.filter((one) => SCENARIOS[one].alone)) await play(name)
await edge?.end()
try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch {} // Edge may still hold it.

/** Programs that a killed Arbor left behind: started by one of ours, or by one that was. */
function leftBehind() {
	if (process.platform !== "win32") return []
	const look = "Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CommandLine, @{n='Ran';e={$_.KernelModeTime + $_.UserModeTime}}, @{n='At';e={([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}} | ConvertTo-Json -Compress"
	const all = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-Command", look], { encoding: "utf8", windowsHide: true, maxBuffer: 1 << 26 }))
	const ours = new Set(started)
	const found = all.filter(({ At }) => At >= begun).sort((one, other) => one.At - other.At).filter((one) => ours.has(one.ParentProcessId) && ours.add(one.ProcessId))
	// One that never ran: Node makes a program asleep and then wakes it, and was killed in between. It does nothing any more.
	for (const { ProcessId } of found.filter(({ Ran }) => !Ran)) try { process.kill(ProcessId) } catch {}
	return found.filter(({ ProcessId, Ran }) => Ran && ProcessId !== process.pid)
}
let left = []
for (let tries = 0; tries < 5 && (!tries || left.length); tries++) await wait(1000), left = leftBehind() // Some end by themselves.
for (const { ProcessId, CommandLine } of left) {
	console.log(`✗ Left running: ${CommandLine?.slice(0, 300)}`)
	try { process.kill(ProcessId) } catch {}
}
const skipped = results.filter(({ why }) => why)
const failed = results.filter(({ checks }) => checks?.some(({ ok }) => !ok))
for (const { name, why } of skipped) console.log(`- ${name}: ${why}`)
writeFileSync(join(OUT, "results.json"), JSON.stringify(results, null, "\t"))
console.log(`\n${results.length - skipped.length - failed.length} of ${results.length - skipped.length} scenarios passed, ${skipped.length} left out, ${((Date.now() - begun) / 1000).toFixed(0)} s. Pictures: .tools/whole/pictures`)
process.exit(failed.length || left.length ? 1 : 0)
