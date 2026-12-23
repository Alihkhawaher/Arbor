// A long chat in a real VS Code, apart from the user's: its own profile, extensions and Cline data, a made-up
// project and a made-up model on this computer. The model reads files and runs commands for STEPS steps, then
// streams a long answer. Measured: each step's time as the chat grows, and in the chat page the state posts
// (count, bytes), long tasks and slow frames.
// Run: node arbor/long-chat/long-chat.mjs <vsix> <label> [steps]
import { execFileSync, spawnSync } from "node:child_process"
import * as fs from "node:fs"
import * as http from "node:http"
import { createRequire } from "node:module"
import * as path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "../..")
const OUT = path.join(ROOT, ".tools/long-chat") // ignored by git: profiles, logs, screenshots
fs.mkdirSync(OUT, { recursive: true })
const VSIX = path.resolve(process.argv[2])
const LABEL = process.argv[3] ?? "run"
const STEPS = Number(process.argv[4] ?? 300)
const { _electron } = createRequire(path.join(ROOT, "apps/vscode/package.json"))("playwright")
const CODE_DIR = "C:/Program Files/Microsoft VS Code"
const RUN = path.join(OUT, `run-${LABEL}`)
const dirs = Object.fromEntries(["user", "extensions", "cline", "project"].map((name) => [name, path.join(RUN, name)]))
fs.rmSync(RUN, { recursive: true, force: true })
for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true })
const write = (file, value) => {
	fs.mkdirSync(path.dirname(file), { recursive: true })
	fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, "\t"))
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (what, test, ms = 15_000) => {
	const end = Date.now() + ms
	for (;;) {
		const value = await test().catch(() => undefined)
		if (value) return value
		if (Date.now() > end) throw new Error(`Not seen in ${ms / 1000} s: ${what}`)
		await wait(200)
	}
}
const log = (...args) => {
	const line = args.join(" ")
	console.log(line)
	fs.appendFileSync(path.join(OUT, `${LABEL}.log`), `${line}\n`)
}
fs.rmSync(path.join(OUT, `${LABEL}.log`), { force: true })

// ---- The made-up project ----

const WORDS = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu".split(" ")
const words = (n, seed) => Array.from({ length: n }, (_, i) => WORDS[(i * 7 + seed) % WORDS.length]).join(" ")
for (let i = 0; i < 10; i++) {
	write(path.join(dirs.project, `src/file${i}.ts`), Array.from({ length: 150 }, (_, l) => `export const v${l} = "${words(10, i + l)}"`).join("\n"))
}
write(path.join(dirs.project, "out.txt"), Array.from({ length: 80 }, (_, l) => `line ${l}: ${words(12, l)}`).join("\n"))
const inProject = (...args) => execFileSync(args[0], args.slice(1), { cwd: dirs.project, windowsHide: true, stdio: "pipe" })
inProject("git", "init", "-q")
inProject("git", "add", ".")
inProject("git", "-c", "user.name=x", "-c", "user.email=x@example.invalid", "commit", "-qm", "start")

// ---- The made-up model ----

const stepTimes = []
let lastRequestAt = 0
let finalStarted = 0
let finalDone = 0
const server = http.createServer((request, response) => {
	const chunks = []
	request.on("data", (chunk) => chunks.push(chunk))
	request.on("end", async () => {
		if (!request.url.endsWith("/chat/completions")) {
			response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ data: [{ id: "made-up" }] }))
			return
		}
		const asked = JSON.parse(Buffer.concat(chunks))
		const now = Date.now()
		if (lastRequestAt) stepTimes.push(now - lastRequestAt)
		lastRequestAt = now
		const step = stepTimes.length
		response.writeHead(200, { "Content-Type": "text/event-stream" })
		const send = (delta, finish = null) =>
			response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "made-up", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)
		send({ role: "assistant", content: "" })
		const usage = () =>
			response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "made-up", choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100 } })}\n\n`)
		if (step < STEPS) {
			const text = `## Step ${step}\n\n${words(60, step)}\n\n\`\`\`ts\n${Array.from({ length: 8 }, (_, i) => `const x${i} = "${words(6, i + step)}"`).join("\n")}\n\`\`\`\n`
			for (let i = 0; i < text.length; i += 120) send({ content: text.slice(i, i + 120) })
			const calls = [
				{ name: "read_files", args: { files: [{ path: path.join(dirs.project, `src/file${step % 10}.ts`) }] } },
			]
			if (step % 4 === 3) calls.push({ name: "run_commands", args: { commands: ["type out.txt"] } })
			send({
				tool_calls: calls.map((call, index) => ({ index, id: `call_${step}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) } })),
			})
			usage()
			send({}, "tool_calls")
		} else {
			finalStarted = Date.now()
			for (let i = 0; i < 300; i++) {
				send({ content: `${i % 30 === 0 ? "\n\nParagraph. " : ""}word${i} ${WORDS[i % WORDS.length]} ` })
				await wait(25)
			}
			usage()
			send({}, "stop")
			finalDone = Date.now()
		}
		response.end("data: [DONE]\n\n")
	})
})
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
const URL_ = `http://127.0.0.1:${server.address().port}/v1`

// ---- Settings ----

const data = path.join(dirs.cline, "data")
const model = { id: "made-up", name: "made-up", contextWindow: 2_000_000, maxInputTokens: 1_900_000, maxTokens: 8_000, capabilities: ["tools", "streaming"] }
write(path.join(data, "globalState.json"), {
	welcomeViewCompleted: true,
	isNewUser: false,
	planModeApiProvider: "openai",
	actModeApiProvider: "openai",
	openAiBaseUrl: URL_,
	__openAiBaseUrlV1Migrated: true,
	planModeOpenAiModelId: "made-up",
	actModeOpenAiModelId: "made-up",
	mode: "act",
	telemetrySetting: "disabled",
	autoApprovalSettings: {
		version: 2,
		enabled: true,
		favorites: [],
		maxRequests: 100000,
		actions: { readFiles: true, readFilesExternally: true, editFiles: true, editFilesExternally: true, executeSafeCommands: true, executeAllCommands: true, useBrowser: true, useMcp: true },
		enableNotifications: false,
	},
})
write(path.join(data, "secrets.json"), { openAiApiKey: "made-up-key" })
write(path.join(data, "settings/models.json"), {
	version: 1,
	providers: Object.fromEntries(["openai", "openai-compatible"].map((id) => [id, { provider: { name: "Made-up", baseUrl: URL_, defaultModelId: "made-up" }, models: { "made-up": model } }])),
})
write(path.join(data, "settings/trusted-workspaces.json"), { trustedWorkspaces: [dirs.project] })
write(path.join(dirs.user, "User/settings.json"), {
	"chat.disableAIFeatures": true,
	"telemetry.telemetryLevel": "off",
	"update.mode": "none",
	"extensions.autoUpdate": false,
	"workbench.startupEditor": "none",
})
const env = { ...process.env, CLINE_DIR: dirs.cline, CLINE_DATA_DIR: data }
for (const name of Object.keys(env)) {
	if (/^(ELECTRON_|VSCODE_|CLAUDE|ANTHROPIC)/.test(name)) delete env[name]
}
const profile = [`--user-data-dir=${dirs.user}`, `--extensions-dir=${dirs.extensions}`]
const installed = spawnSync("cmd.exe", ["/c", path.join(CODE_DIR, "bin/code.cmd"), "--install-extension", VSIX, ...profile], { env, encoding: "utf8", windowsHide: true })
log("install:", installed.stdout.trim().split("\n").at(-1), installed.status)

// ---- The page's own counters ----

const PROBE = `(() => {
	if (window.__probe) return
	const p = { posts: 0, postBytes: 0, partials: 0, longTasks: 0, longMs: 0, slowFrames: 0, worstFrame: 0, frames: 0 }
	window.__probe = p
	window.addEventListener("message", (event) => {
		const d = event.data
		const r = d && (d.grpc_response || d.grpcResponse || d)
		const text = r && r.message && typeof r.message === "object" ? r.message.stateJson : undefined
		if (typeof text === "string") {
			p.posts++; p.postBytes += text.length
			if (text.length < 65536) { try { const s = JSON.parse(text); window.__chatLength = s.clineMessagesDelta ? s.clineMessagesDelta.total : (s.clineMessages || []).length } catch {} }
		}
		else if (r && r.message && r.message.ts) p.partials++
	})
	new PerformanceObserver((list) => { for (const e of list.getEntries()) { p.longTasks++; p.longMs += e.duration } }).observe({ type: "longtask", buffered: false })
	let last = performance.now()
	const frame = (t) => { const gap = t - last; last = t; p.frames++; if (gap > 50) p.slowFrames++; if (gap > p.worstFrame) p.worstFrame = gap; requestAnimationFrame(frame) }
	requestAnimationFrame(frame)
})()`
const read = (frame) => frame.evaluate(() => { const p = window.__probe; const copy = { ...p }; for (const k of Object.keys(p)) p[k] = 0; return copy })

let app
let page
try {
	app = await _electron.launch({ executablePath: path.join(CODE_DIR, "Code.exe"), env, args: [...profile, "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes", "--disable-updates", "--disable-crash-reporter", dirs.project] })
	page = await app.firstWindow()
	await page.setViewportSize({ width: 1500, height: 950 }).catch(() => {})
	await page.locator(".monaco-workbench").waitFor({ timeout: 60_000 })
	await page.locator('.activitybar a[aria-label*="Arbor"]').first().click()
	await until("the Sessions list", async () => (await page.locator(".sidebar").innerText()).match(/session/i), 60_000)
	await page.locator(".sidebar .pane-header, .sidebar .composite.title").first().hover()
	await page.locator('.sidebar .action-label[aria-label^="New Session"]').first().click({ timeout: 10_000 })
	const chat = await until("a chat page", async () => {
		for (const frame of page.frames()) {
			if (await frame.locator('[data-testid="chat-input"]').isVisible().catch(() => false)) return frame
		}
	}, 60_000)
	await chat.evaluate(PROBE)
	await chat.locator('[data-testid="chat-input"]').fill("Made-up long task: read and check the project, step by step.")
	await chat.locator('[data-testid="send-button"]').click()
	const started = Date.now()
	let reported = 0
	while (!finalStarted) {
		await wait(1000)
		if (Date.now() - started > 40 * 60_000) throw new Error("the steps took over 40 minutes")
		const done = stepTimes.length
		if (done >= reported + 50) {
			const recent = stepTimes.slice(reported, done)
			const p = await read(chat)
			const rows = await chat.locator("[data-message-ts]").count().catch(() => -1)
			log(
				`steps ${reported}-${done}: step ${(recent.reduce((a, b) => a + b, 0) / recent.length).toFixed(0)} ms avg,`,
				`state posts ${p.posts} (${(p.postBytes / 1024 / 1024).toFixed(1)} MiB, ${(p.postBytes / Math.max(1, p.posts) / 1024).toFixed(0)} KiB each),`,
				`partials ${p.partials}, long tasks ${p.longTasks} (${p.longMs.toFixed(0)} ms), slow frames ${p.slowFrames}, worst ${p.worstFrame.toFixed(0)} ms, rows mounted ${rows}`,
			)
			reported = done
		}
	}
	await read(chat)
	await until("the final answer", async () => finalDone, 120_000)
	await wait(1500)
	const p = await read(chat)
	const streamMs = finalDone - finalStarted
	log(
		`final answer (300 pieces over ${(streamMs / 1000).toFixed(1)} s): state posts ${p.posts} (${(p.postBytes / 1024 / 1024).toFixed(1)} MiB),`,
		`partials ${p.partials}, long tasks ${p.longTasks} (${p.longMs.toFixed(0)} ms), frames ${p.frames}, slow frames ${p.slowFrames}, worst ${p.worstFrame.toFixed(0)} ms`,
	)
	const shown = await until("the last words", async () => ((await chat.locator("body").innerText()).includes("word299") ? true : undefined), 30_000).catch(() => false)
	const messageCount = await chat.evaluate(() => document.querySelectorAll("[data-message-ts]").length)
	log(`distance from the bottom at the end of the answer: ${await chat.locator(".scrollable").first().evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))} px`)
	log(`last words shown: ${shown}; rows mounted ${messageCount}; steps ${stepTimes.length}; chat messages ${await chat.evaluate(() => window.__chatLength ?? "not seen")}`)
	// Scroll to the top and back, timing it.
	const t0 = Date.now()
	await chat.locator(".scrollable").first().evaluate((el) => el.scrollTo({ top: 0 }))
	await wait(1500)
	const top = await read(chat)
	log(`scrolled to the top in ${Date.now() - t0} ms: long tasks ${top.longTasks} (${top.longMs.toFixed(0)} ms), worst frame ${top.worstFrame.toFixed(0)} ms`)
	await page.screenshot({ path: path.join(OUT, `${LABEL}-top.png`) }).catch(() => {})
} catch (error) {
	log("FAILED:", error.message.split("\n")[0])
	await page?.screenshot({ path: path.join(OUT, `${LABEL}-failed.png`) }).catch(() => {})
} finally {
	await app?.close().catch(() => {})
	server.close()
}
