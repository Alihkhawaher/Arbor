/**
 * A made-up Windows app and who sits before it, so that `both.mjs` can be tried on a computer where the real one must not be started. It keeps all it has in one open file.
 * `install` puts it where Arbor looks; as a program it does `--vault-sync` and `--ad-lists`, by the lines that both Arbors have agreed on, and answers as the script wants it.
 */
import { spawn, execFileSync } from "node:child_process"
import { createHmac, randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"

const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const RULE = "||example.com/made-up-felt.gif"
const login = (site, password) => ({ label: "Shoe shop", kind: "login", fields: { site, user: "omar", password }, ask: false })

/** What it keeps, in a file beside the program, and the words for the other script. */
function world(file) {
	const kept = () => JSON.parse(readFileSync(file, "utf8")), whole = (to, what) => (writeFileSync(`${to}.new`, JSON.stringify(what)), renameSync(`${to}.new`, to)), { meet } = kept()
	return {
		kept, keep: (change) => { const all = kept(); change(all); whole(file, all); return all },
		tell: (name, what = {}) => whole(join(meet, `app-${name}.json`), what),
		hear: async (name) => { for (const file = join(meet, `vscode-${name}.json`); ; await wait(50)) if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) },
	}
}

/** Puts it into the made-up LOCALAPPDATA, and begins with what somebody does there. Arbor asks the registry for its version: this copy of Arbor gets one without. */
let drives
export function install({ w, meet, what, extensions }) {
	const folder = join(w.env().LOCALAPPDATA, "Programs/Arbor"), file = join(folder, "made-up.json")
	mkdirSync(folder, { recursive: true })
	writeFileSync(file, JSON.stringify({ meet, syncs: 0, salt: randomBytes(32).toString("hex"), marks: {}, sites: [], rules: [], entries: {
		"shoe-shop": login("https://shoes.example", "made-up-shoes-1"), "shoe-card": { label: "Shoe card", kind: "card", fields: { number: "4242424242424242", holder: "Omar", until: "08/29", code: "123" }, ask: true },
	} }))
	execFileSync("bun", ["build", "--compile", import.meta.filename, `--outfile=${join(folder, "arbor.exe")}`], { stdio: "ignore", windowsHide: true })
	const own = join(extensions, readdirSync(extensions).find((name) => name.startsWith("arbor.arbor-")))
	const [code] = readdirSync(own, { recursive: true }).map((name) => join(own, String(name))).filter((name) => /\.[cm]?js$/.test(name) && readFileSync(name, "utf8").includes("DisplayVersion"))
	const text = readFileSync(code, "utf8"), made = text.replace(/\["query",[\w$]+,"\/v","DisplayVersion"\]/, '["/d","/c","echo DisplayVersion REG_SZ 0.1.26"]').replace('"reg.exe"', '"cmd.exe"')
	if (made.includes('"reg.exe"') || made.includes('"/v","DisplayVersion"')) throw new Error("Arbor asks for the version in another way now")
	writeFileSync(code, made)
	drives = spawn(process.execPath, [import.meta.filename, "drives", what, file], { stdio: ["ignore", "inherit", "inherit"], windowsHide: true })
}
export const over = () => drives?.kill()

/** What somebody does there, besides the answers to a sync. */
async function drive(what, file) {
	const { kept, keep, tell, hear } = world(file)
	tell("ready", { version: "made up" })
	if (what === "sync") {
		await hear("changed")
		keep(({ entries }) => { entries["shoe-shop"].fields.password = "made-up-shoes-2"; delete entries["shoe-card"] })
		tell("changed")
		await hear("5-cancelled")
		return tell("5-gone")
	}
	await hear("2")
	tell("2", { sites: kept().sites })
	keep((all) => { all.sites = [] })
	tell("3")
	await hear("3")
	keep(({ rules }) => rules.push({ rule: RULE, by: "user", site: "" }))
	tell("4", { rule: RULE })
	await hear("5")
	tell("5", { rules: kept().rules.map(({ rule }) => rule) })
	tell("6", { code: 0 })
}

let lines
const next = async () => { const { value, done } = await (lines ??= createInterface({ input: process.stdin })[Symbol.asyncIterator]()).next(); return done ? process.exit(0) : JSON.parse(value) }
const say = (what) => process.stdout.write(`${JSON.stringify(what)}\n`)

async function syncs({ kept, keep, tell, hear }) {
	const { salt, syncs: n } = keep((all) => { all.syncs++ }), number = String(1000 + (randomBytes(2).readUInt16LE() % 9000))
	const markOf = ({ kind, fields }) => createHmac("sha256", Buffer.from(salt, "hex")).update(JSON.stringify([kind, Object.keys(fields).filter((one) => fields[one]).sort().map((one) => [one, fields[one]])])).digest("hex")
	await next()
	say({ do: "number", version: 1, number, salt })
	const list = await next(), { entries, marks } = kept(), there = Object.fromEntries(list.entries.filter(({ name }) => !name.startsWith("provider/")).map((one) => [one.name, one]))
	const give = [], put = [], from = [], here = []
	for (const name of new Set([...Object.keys(entries), ...Object.keys(there)])) {
		const [mine, theirs, met] = [entries[name] && markOf(entries[name]), there[name]?.mark, marks[name]]
		if (mine && theirs) mine !== theirs && (met?.there === theirs ? put : give).push(name)
		else if (met) (mine ? here : from).push(name) // Where it still is, there it goes.
		else (mine ? put : give).push(name)
	}
	const updated = give.length + put.length, deleted = from.length + here.length
	if (!updated && !deleted) return tell(n, { updated, deleted }), say({ do: "end", says: "Both have the same already." })
	const shown = await hear(n)
	if (shown.number !== number) return tell("over", { why: "Another number" }), say({ do: "end", error: "Another number." })
	if (n === 4) return tell(4, { ticked: 0 }), say({ do: "end", error: "You said no in the Windows app." })
	if (n === 5) return tell(5, { number, ticked: 0 }), next()
	if (updated) {
		say({ do: "take", id: 1, give, put: put.map((name) => ({ name, ...entries[name] })), remove: [] })
		const took = await next()
		keep((all) => {
			for (const { name, label, kind, fields, ask } of took.entries) all.entries[name] = { label, kind, fields, ask }
			for (const name of [...give, ...put]) all.marks[name] = { there: took.marks[name] ?? there[name].mark }
		})
		if (deleted) tell(`${n}-updated`, { updated, deleted }), await hear(`${n}-updated`)
	}
	if (deleted) {
		say({ do: "take", id: 2, give: [], put: [], remove: from })
		await next()
		keep((all) => { for (const name of [...from, ...here]) delete all.entries[name], delete all.marks[name] })
	}
	tell(n, n === 1 ? { number, updated, deleted } : { updated, deleted })
	say({ do: "end", says: `${updated} updated, ${deleted} deleted.` })
}

async function lists({ kept, keep }) {
	const of = (page) => new URL(page.includes("://") ? page : `http://${page}`).hostname
	const DOES = {
		hello: () => ({ version: 1, script: "0", sites: kept().sites, rules: kept().rules }),
		look: () => ({ sites: kept().sites, rules: kept().rules }),
		judge: ({ page, url, kind }) => {
			const { sites, rules } = kept(), rule = rules.find(({ rule }) => url.includes(rule.slice(2)))?.rule
			if (sites.includes(of(page))) return { goes: true }
			// As the real lists do, so that a page that waits for this one's answer goes on.
			const instead = !rule && /doubleclick/.test(url) && /^(Fetch|XHR)$/.test(kind) && { type: "text/plain", body: "" }
			return rule || /doubleclick|taboola|criteo|\/banner_468\./.test(url) ? { goes: false, network: of(url), ...(rule && { rule }), ...(instead && { instead }) } : { goes: true }
		},
		hide: () => ({ css: null }),
		site: ({ page }) => ({ site: of(page), on: !kept().sites.includes(of(page)) }),
		"let in": ({ page, is }) => ({ sites: keep((all) => { all.sites = [...all.sites.filter((one) => one !== of(page)), ...(is ? [of(page)] : [])] }).sites }),
		add: ({ rule, by, site }) => ({ rules: keep(({ rules }) => rules.some((one) => one.rule === rule) || rules.push({ rule, by, site })).rules }),
		take: ({ rule }) => ({ rules: keep((all) => { all.rules = all.rules.filter((one) => one.rule !== rule) }).rules }),
	}
	for (;;) {
		const asked = await next()
		say({ id: asked.id, ...(DOES[asked.do]?.(asked) ?? { error: "What is that?" }) })
	}
}

const [as, ...rest] = process.argv.slice(2)
if (as === "drives") await drive(...rest), process.exit(0)
if (/^--(vault-sync|ad-lists)$/.test(as)) await (as === "--vault-sync" ? syncs : lists)(world(join(dirname(process.execPath), "made-up.json"))), setTimeout(() => process.exit(0), 200)
