/** Where the time goes between Enter on a server's key and its models on the page: each line begins with the seconds after Enter, below 0 for what was before. */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

/** `w`: the world with its made-up server; `begun`: when Enter was pressed; `from`: when the page was opened, as the work may begin there. No line has more of a file than its name, and none the key. */
export function timesSince(begun, from, { w, code }) {
	const now = Date.now(), lines = [], after = (at) => ((at - begun) / 1000).toFixed(1)
	const add = (at, what, since = from) => at >= since && lines.push([at, `${after(at)} s ${what}`.replaceAll(w.server.key, "[the key]")])
	const none = (what) => lines.push([now, `${after(now)} s ${what}`])

	for (const name of ["connect", "."].flatMap((folder) => (existsSync(join(w.data, folder)) ? readdirSync(join(w.data, folder)).map((one) => join(folder, one)) : [])).filter((name) => /vault|^(providers|models)\.json$/.test(name))) {
		const { birthtimeMs, mtimeMs } = statSync(join(w.data, name), { throwIfNoEntry: false }) ?? {}
		add(birthtimeMs, `file: ${name} is there`)
		if (mtimeMs - birthtimeMs > 100) add(mtimeMs, `file: ${name} is written again`)
	}

	const heard = w.server.heard.filter(({ at }) => at >= from)
	for (const { at, what } of heard.slice(0, 40)) add(at, `server: ${what}`)
	if (!heard.some(({ at, what }) => at >= begun && /^asked/.test(what))) none("server: nobody asked it anything after Enter")

	const logs = join(code.profile, "logs"), last = existsSync(logs) && readdirSync(logs).filter((one) => existsSync(join(logs, one, "window1/exthost/exthost.log"))).sort().at(-1)
	const log = (name) => (last && existsSync(join(logs, last, "window1", name)) ? readFileSync(join(logs, last, "window1", name), "utf8").split(/\r?\n/) : [])
	const own = log("exthost/exthost.log")
	const host = Number(own.map((line) => /Extension host with pid (\d+) started/.exec(line)?.[1]).filter(Boolean).at(-1))
	const under = (id, deep = 0) => id === host || (deep < 9 && code.programs.has(id) && under(code.programs.get(id).parent, deep + 1))
	// All since VS Code's start: Arbor may begin with its vault before the page is opened.
	const programs = [...code.programs.values()].filter(({ parent, name }) => (!host || under(parent)) && name !== "conhost.exe").slice(-30)
	for (const { at, name, ended } of programs) add(at, `program: ${name}, ${ended ? `until ${after(ended)} s` : "still running"}`, 0)
	if (!programs.length) none(`program: ${host ? "the extension host" : "VS Code"} started none`)

	// Arbor has no output channel of its own: what goes wrong in it stands in the window's log.
	for (const [name, all] of [["extension host", own], ["window", log("renderer.log")]]) {
		const lines = all.map((line) => /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3}) (.*)/.exec(line)).filter(Boolean).map(([, day, time, text]) => [Date.parse(`${day}T${time}`), text]).filter(([at]) => at >= from)
		for (const [at, text] of lines.slice(-12)) add(at, `log of the ${name}: ${text.slice(0, 300)}`)
		if (!lines.length) none(`log of the ${name}: nothing`)
	}
	return lines.sort(([one], [other]) => one - other).map(([, text]) => text)
}
