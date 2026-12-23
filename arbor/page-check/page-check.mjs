// The built chat page in a hidden browser, with a made-up chat and nothing of VS Code: pictures of its screens, what
// its lists and fields do, and how fast a long chat is. With two builds: which pictures differ, and both speeds.
// Run: node arbor/page-check/page-check.mjs <build folder> [<build folder to compare with>] [--pictures] [--only <part of a name>]
// Results: .tools/page-check/<folder's name>/*.png and, where two differ, .tools/page-check/differs/*.png.
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { makeLongChat } from "../../apps/vscode/src/shared/long-chat-fixture.ts";

const ROOT = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../..",
);
const OUT = path.join(ROOT, ".tools/page-check");
const { chromium } = createRequire(path.join(ROOT, "apps/vscode/package.json"))(
	"playwright",
);
const args = process.argv.slice(2);
const only = args.includes("--only")
	? args.splice(args.indexOf("--only"), 2)[1]
	: "";
const picturesOnly =
	args.includes("--pictures") &&
	args.splice(args.indexOf("--pictures"), 1).length > 0;
const builds = args.map((dir) => path.resolve(dir));
const NOW = new Date("2026-01-02T03:04:05Z");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const T = NOW.getTime() - 600_000;
const say = (n, kind, text, more = {}) => ({
	ts: T + n * 1000,
	type: "say",
	say: kind,
	text,
	seq: n,
	epoch: 1,
	...more,
});
const tool = (n, value) => say(n, "tool", JSON.stringify(value));
const REPLY = `## What I found

The **total** is wrong because \`sum\` starts at 1. See [the file](src/sum.ts).

1. Read the list
2. Start at *zero*
   - nested point
   - another

> A quoted line

| Name | Value |
|---|---:|
| one | 1 |
| two | 22 |

\`\`\`ts
export const sum = (list: number[]) => list.reduce((a, b) => a + b, 0) // from zero
\`\`\`
`;
const CHAT = [
	say(1, "task", "Find out why the total is wrong, and fix it"),
	say(
		2,
		"api_req_started",
		JSON.stringify({ request: "x", tokensIn: 1200, tokensOut: 90, cost: 0.01 }),
	),
	say(
		3,
		"reasoning",
		"The total is one too high, so I look at where it starts.",
	),
	tool(4, { tool: "readFile", path: "src/sum.ts", content: "src/sum.ts" }),
	tool(5, {
		tool: "searchFiles",
		path: "src",
		regex: "sum",
		filePattern: "*.ts",
		content: "Found 1 result.\n\nsrc/sum.ts\n│export const sum",
	}),
	tool(6, {
		tool: "editedExistingFile",
		path: "src/sum.ts",
		diff: "@@ -1,1 +1,1 @@\n-  (a, b) => a + b, 1)\n+  (a, b) => a + b, 0)\n",
	}),
	say(7, "command", "bun test\nOutput:\n3 pass\n0 fail", {
		commandCompleted: true,
	}),
	say(8, "text", REPLY),
	say(9, "user_feedback", "Thanks. Also the average?"),
	say(10, "error", "The made-up server did not answer"),
	say(11, "completion_result", "Both are right now. **Tests pass.**"),
];
const STATE = {
	version: "4.1.0",
	stateVersion: 1,
	epoch: 1,
	clineMessages: CHAT,
	turnState: { phase: "completed", seq: 11 },
	currentTaskItem: {
		id: "t1",
		ts: T,
		task: "Find out why the total is wrong, and fix it",
		tokensIn: 1200,
		tokensOut: 90,
		totalCost: 0.01,
	},
	queuedPrompts: [],
	taskHistory: Array.from({ length: 30 }, (_, i) => ({
		id: `h${i}`,
		ts: T - i * 86_400_000,
		task: `Made-up task number ${i}`,
		tokensIn: 1000 * i,
		tokensOut: 100,
		totalCost: i / 100,
		size: 2048,
		isFavorited: i === 2,
		modelId: "made-up",
	})),
	apiConfiguration: {
		planModeApiProvider: "openai",
		actModeApiProvider: "openai",
		openAiBaseUrl: "http://made-up.test/v1",
		actModeOpenAiModelId: "made-up",
		planModeOpenAiModelId: "made-up",
		openAiApiKey: "x",
	},
	autoApprovalSettings: {
		version: 2,
		enabled: true,
		actions: { readFiles: true },
		enableNotifications: false,
	},
	browserSettings: { viewport: { width: 900, height: 600 } },
	mode: "act",
	platform: "win32",
	welcomeViewCompleted: true,
	planActSeparateModelsSetting: false,
	mcpDisplayMode: "markdown",
	shellIntegrationTimeout: 4000,
	vscodeTerminalExecutionMode: "backgroundExec",
	favoritedModelIds: [],
	workspaceRoots: [{ path: "C:/made-up", name: "made-up" }],
	primaryRootIndex: 0,
	lastDismissedInfoBannerVersion: 99,
	lastDismissedModelBannerVersion: 99,
	lastDismissedCliBannerVersion: 99,
	globalClineRulesToggles: { "C:/made-up/rules.md": true },
	localClineRulesToggles: {},
	enableCheckpointsSetting: true,
	hooksEnabled: true,
};
const SERVERS = [
	{
		name: "made-up",
		status: "connected",
		config: "{}",
		tools: [
			{
				name: "look",
				description: "Looks something up",
				inputSchema:
					'{"type":"object","properties":{"what":{"type":"string","description":"What to look for"}},"required":["what"]}',
			},
		],
		resources: [],
		resourceTemplates: [],
		prompts: [],
	},
	{
		name: "broken",
		status: "disconnected",
		error: "It did not start",
		config: "{}",
		tools: [],
		resources: [],
		resourceTemplates: [],
		prompts: [],
	},
];

const COLORS = `:root{--vscode-font-family:"Segoe UI",sans-serif;--vscode-font-size:13px;--vscode-editor-font-size:13px;--vscode-editor-line-height:19px;--vscode-editor-font-family:Consolas,monospace;
--vscode-foreground:#ccc;--vscode-editor-foreground:#ccc;--vscode-editor-background:#1f1f1f;--vscode-sideBar-background:#181818;--vscode-input-background:#313131;--vscode-input-foreground:#ccc;--vscode-input-border:#3c3c3c;--vscode-input-placeholderForeground:#989898;--vscode-focusBorder:#0078d4;--vscode-descriptionForeground:#9d9d9d;--vscode-errorForeground:#f85149;
--vscode-button-background:#0078d4;--vscode-button-foreground:#fff;--vscode-button-hoverBackground:#026ec1;--vscode-button-secondaryBackground:#313131;--vscode-button-secondaryForeground:#ccc;--vscode-textLink-foreground:#4daafc;--vscode-textCodeBlock-background:#2b2b2b;--vscode-editorGroup-border:#ffffff17;--vscode-panel-border:#2b2b2b;--vscode-widget-border:#313131;
--vscode-dropdown-background:#313131;--vscode-dropdown-foreground:#ccc;--vscode-dropdown-border:#3c3c3c;--vscode-list-hoverBackground:#2a2d2e;--vscode-list-activeSelectionBackground:#04395e;--vscode-list-activeSelectionForeground:#fff;--vscode-badge-background:#616161;--vscode-badge-foreground:#f8f8f8;--vscode-checkbox-background:#313131;--vscode-checkbox-border:#3c3c3c;--vscode-checkbox-foreground:#ccc;--vscode-menu-background:#1f1f1f;--vscode-menu-foreground:#ccc;--vscode-toolbar-hoverBackground:#5a5d5e50;--vscode-editorHoverWidget-background:#202020;--vscode-quickInput-background:#222}
body{margin:0;background:var(--vscode-sideBar-background);color:var(--vscode-foreground);font:13px "Segoe UI",sans-serif}
*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}`;

/** Plays the extension's part in the page: answers what it asks, and keeps what it said. */
function extension({ state, servers }) {
	const open = {};
	const sent = [];
	const tell = (id, message, streaming) =>
		window.postMessage(
			{
				type: "grpc_response",
				grpc_response: { message, request_id: id, is_streaming: streaming },
			},
			"*",
		);
	const FIRST = {
		subscribeToState: () => ({ stateJson: JSON.stringify(window.arbor.state) }),
		subscribeToMcpServers: () => ({ mcpServers: servers }),
	};
	window.arbor = {
		state,
		sent,
		errors: [],
		tell: (method, message) =>
			(open[method] ?? []).forEach((id) => tell(id, message, true)),
	};
	window.addEventListener("error", (event) =>
		window.arbor.errors.push(String(event.message)),
	);
	window.addEventListener("unhandledrejection", (event) =>
		window.arbor.errors.push(String(event.reason)),
	);
	let kept;
	window.acquireVsCodeApi = () => ({
		getState: () => kept,
		setState: (value) => {
			kept = value;
		},
		postMessage({ grpc_request: request }) {
			if (!request) return;
			const { method, request_id: id, is_streaming: streaming } = request;
			sent.push(method);
			if (streaming) {
				(open[method] ??= []).push(id);
				if (FIRST[method]) tell(id, FIRST[method](), true);
			} else {
				tell(
					id,
					method === "getLatestState"
						? FIRST.subscribeToState()
						: method === "searchFiles"
							? {
									results: ["src/sum.ts", "src/list.ts"].map((path) => ({
										path,
										type: "file",
										label: path,
									})),
								}
							: {
									values: [],
									profiles: [],
									models: {},
									stateJson: "{}",
									value: method === "getSessionMemory" ? "null" : "{}",
									results: [],
									tasks: [],
									commits: [],
									providers: [],
								},
					false,
				);
			}
		},
	});
}

const TYPES = {
	".js": "text/javascript",
	".css": "text/css",
	".html": "text/html",
	".ttf": "font/ttf",
	".woff2": "font/woff2",
	".svg": "image/svg+xml",
	".png": "image/png",
};
const browser = await chromium.launch({ channel: "msedge", headless: true });

async function openPage(dir, state, size = { width: 520, height: 900 }) {
	const context = await browser.newContext({
		viewport: size,
		deviceScaleFactor: 1,
		reducedMotion: "reduce",
	});
	const page = await context.newPage();
	await page.clock.setFixedTime(NOW);
	await page.route("**/*", (route) => {
		const { pathname, hostname } = new URL(route.request().url());
		if (hostname !== "page.test") return route.abort();
		if (pathname === "/")
			return route.fulfill({
				contentType: "text/html",
				body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/assets/index.css"><style>${COLORS}</style></head><body><div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>`,
			});
		const file = path.join(dir, pathname);
		return fs.existsSync(file)
			? route.fulfill({
					contentType: TYPES[path.extname(file)] ?? "application/octet-stream",
					body: fs.readFileSync(file),
				})
			: route.fulfill({ status: 404 });
	});
	const complaints = [];
	page.on("pageerror", (error) => complaints.push(error.message));
	page.on(
		"console",
		(message) =>
			message.type() === "error" &&
			!/Failed to load resource|ERR_FAILED|Zero-sized/.test(message.text()) &&
			complaints.push(message.text().slice(0, 300)),
	);
	await page.addInitScript(extension, { state, servers: SERVERS });
	await page.goto("https://page.test/");
	await page
		.waitForFunction(
			() => document.querySelector("#root")?.childElementCount > 0,
			undefined,
			{ timeout: 6000, polling: 100 },
		)
		.catch(() => complaints.push("nothing is shown"));
	await rest(page);
	return { page, complaints, close: () => context.close() };
}

/** Until the page has neither changed nor scrolled for 700 ms: the chat scrolls to its end by itself, the last time
 * 500 ms after its rows have their heights, and a click before that ends elsewhere from one run to the next. */
const rest = (page) =>
	page.evaluate(
		() =>
			new Promise((resolve) => {
				const end = () => {
					observer.disconnect();
					document.removeEventListener("scroll", moved, true);
					resolve();
				};
				let timer = setTimeout(end, 700);
				const moved = () => {
					clearTimeout(timer);
					timer = setTimeout(end, 700);
				};
				const observer = new MutationObserver(moved);
				observer.observe(document, {
					subtree: true,
					childList: true,
					attributes: true,
					characterData: true,
				});
				document.addEventListener("scroll", moved, true);
				setTimeout(end, 6000);
			}),
	);

const show = (page, method, message = { value: "x" }) =>
	page.evaluate(
		([method, message]) => window.arbor.tell(method, message),
		[method, message],
	);
const input = (page) => page.getByTestId("chat-input");

/** Each: a name, what to do, and it is photographed. A text it gives back is compared too. */
const SCREENS = [
	["chat", {}, async () => {}],
	[
		"chat, from the top",
		{},
		async (page) => {
			await page.mouse.move(250, 400);
			for (let i = 0; i < 6; i++) {
				await page.mouse.wheel(0, -600);
				await wait(60);
			}
		},
	],
	[
		"empty",
		{
			clineMessages: [],
			currentTaskItem: undefined,
			turnState: { phase: "idle", seq: 1 },
		},
		async () => {},
	],
	[
		"welcome",
		{
			welcomeViewCompleted: false,
			currentTaskItem: undefined,
			clineMessages: [],
			apiConfiguration: {},
		},
		async (page) => {
			await page.getByRole("button", { name: "Continue" }).click();
		},
	],
	[
		"question",
		{
			clineMessages: [
				...CHAT.slice(0, 5),
				{
					ts: T + 20_000,
					type: "ask",
					ask: "followup",
					seq: 20,
					epoch: 1,
					text: JSON.stringify({
						question: "Which one?",
						options: ["The first", "The second"],
					}),
				},
			],
			turnState: { phase: "awaiting_followup", seq: 20 },
		},
		async () => {},
	],
	[
		"approval",
		{
			clineMessages: [
				...CHAT.slice(0, 5),
				{
					ts: T + 20_000,
					type: "ask",
					ask: "command",
					seq: 20,
					epoch: 1,
					text: "bun run build",
				},
			],
			turnState: { phase: "awaiting_approval", seq: 20 },
		},
		async () => {},
	],
	[
		"typing",
		{},
		async (page) => {
			await input(page).pressSequentially("one line\\");
			await page.keyboard.press("Shift+Enter");
			await input(page).pressSequentially("two\nthree".replace("\n", " "));
			await page.keyboard.press("ArrowLeft");
			await page.keyboard.type("!");
			return input(page).inputValue();
		},
	],
	[
		"a long text in the field",
		{},
		async (page) => {
			await input(page).fill(
				Array.from({ length: 14 }, (_, i) => `line ${i}`).join("\n"),
			);
			return `${(await input(page).boundingBox()).height} high`;
		},
	],
	[
		"slash menu",
		{},
		async (page) => {
			await input(page).pressSequentially("/");
			await wait(200);
		},
	],
	[
		"slash menu, chosen",
		{},
		async (page) => {
			await input(page).pressSequentially("/co");
			await wait(200);
			await page.keyboard.press("Enter");
			await wait(100);
			return input(page).inputValue();
		},
	],
	[
		"mention menu",
		{},
		async (page) => {
			await input(page).pressSequentially("see @");
			await wait(400);
		},
	],
	[
		"sent",
		{},
		async (page) => {
			await input(page).pressSequentially("Hello");
			await page.keyboard.press("Enter");
			await wait(200);
			return `${await input(page).inputValue()}|${await page.evaluate(() => window.arbor.sent.filter((name) => /askResponse|newTask|resume/i.test(name)).join())}`;
		},
	],
	[
		"history",
		{},
		async (page) => {
			await show(page, "subscribeToHistoryButtonClicked", {});
			await wait(300);
		},
	],
	[
		"history, searched",
		{},
		async (page) => {
			await show(page, "subscribeToHistoryButtonClicked", {});
			await wait(300);
			await page
				.locator("vscode-text-field input, input[type=text], input:not([type])")
				.first()
				.pressSequentially("number 7");
			await wait(300);
		},
	],
	[
		"servers",
		{},
		async (page) => {
			await show(page, "subscribeToMcpButtonClicked", {});
			await wait(300);
		},
	],
	[
		"servers, one opened",
		{},
		async (page) => {
			await show(page, "subscribeToMcpButtonClicked", {});
			await wait(300);
			await page.getByText("made-up", { exact: true }).first().click();
			await wait(300);
		},
	],
	[
		"servers, remote",
		{},
		async (page) => {
			await show(page, "subscribeToMcpButtonClicked", {});
			await wait(300);
			await page.getByText("Remote Servers").first().click();
			await wait(200);
		},
	],
	[
		"settings",
		{},
		async (page) => {
			await show(page, "subscribeToSettingsButtonClicked", {});
			await wait(400);
		},
	],
	...[
		"features",
		"terminal",
		"general",
		"about",
		"media",
		"memory",
		"vault",
	].map((tab) => [
		`settings, ${tab}`,
		{},
		async (page) => {
			await show(page, "subscribeToSettingsButtonClicked", {});
			await wait(300);
			const button = page.getByTestId(`tab-${tab}`);
			if (!(await button.count())) return "no such tab";
			await button.click();
			await wait(400);
		},
	]),
	[
		"settings, providers searched",
		{},
		async (page) => {
			await show(page, "subscribeToSettingsButtonClicked", {});
			await rest(page);
			const field = page
				.locator(
					"#api-provider input, input#api-provider, [data-testid=provider-selector-input] input, [data-testid=provider-selector-input]",
				)
				.first();
			await field.click();
			await rest(page);
			await page.keyboard.type("an");
			await wait(300);
		},
	],
	["settings tab", { settingsTab: true }, async () => {}],
	[
		"model picker",
		{},
		async (page) => {
			await page
				.getByTestId("model-display")
				.or(page.getByText("made-up").last())
				.first()
				.click();
			await wait(400);
		},
	],
	[
		"a tick's window",
		{},
		async (page) => {
			const button = page.getByText(/Auto-approve/i).first();
			if (await button.count()) await button.click();
			await wait(300);
		},
	],
	[
		"plan and act",
		{},
		async (page) => {
			const plan = page
				.getByTestId("mode-switch")
				.or(page.getByText("Plan", { exact: true }))
				.first();
			await plan.hover();
			await wait(900);
		},
	],
	["wide", {}, async () => {}, { width: 1200, height: 800 }],
];

/** A picture once nothing moves any more. */
async function still(page) {
	let before = await page.screenshot();
	for (let i = 0; i < 12; i++) {
		await wait(250);
		const now = await page.screenshot();
		if (now.equals(before)) break;
		before = now;
	}
	return before;
}

async function pictures(dir) {
	const to = path.join(OUT, path.basename(dir));
	fs.mkdirSync(to, { recursive: true });
	const found = {};
	const one = async ([name, state, work, size]) => {
		const opened = await openPage(dir, { ...STATE, ...state }, size);
		let said = "";
		try {
			said =
				(await Promise.race([
					work(opened.page),
					wait(12_000).then(() => {
						throw new Error("took longer than 12 s");
					}),
				])) ?? "";
		} catch (error) {
			said = `FAILED: ${String(error.message).split("\n")[0]}`;
		}
		const picture = await still(opened.page);
		fs.writeFileSync(path.join(to, `${name}.png`), picture);
		found[name] = {
			said,
			picture,
			complaints: opened.complaints,
			text: await opened.page.evaluate(() => document.body.innerText),
		};
		await opened.close();
	};
	const todo = SCREENS.filter(([name]) => name.includes(only));
	await Promise.all(
		Array.from({ length: 5 }, async () => {
			while (todo.length) await one(todo.shift());
		}),
	);
	return found;
}

/** How many of the points differ between two pictures; the browser itself reads them. */
async function differ(page, a, b, file) {
	const [count, url] = await page.evaluate(
		async ([a, b]) => {
			const read = async (data) => {
				const bitmap = await createImageBitmap(
					await (await fetch(`data:image/png;base64,${data}`)).blob(),
				);
				const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
				const context = canvas.getContext("2d");
				context.drawImage(bitmap, 0, 0);
				return context.getImageData(0, 0, bitmap.width, bitmap.height);
			};
			const [one, two] = [await read(a), await read(b)];
			const canvas = document.createElement("canvas");
			canvas.width = one.width * 3;
			canvas.height = one.height;
			const context = canvas.getContext("2d");
			const marks = new ImageData(one.width, one.height);
			let count = 0;
			for (let i = 0; i < one.data.length; i += 4) {
				const off =
					Math.abs(one.data[i] - two.data[i]) +
					Math.abs(one.data[i + 1] - two.data[i + 1]) +
					Math.abs(one.data[i + 2] - two.data[i + 2]);
				if (off > 24) {
					count++;
					marks.data.set([255, 0, 0, 255], i);
				} else marks.data.set([20, 20, 20, 255], i);
			}
			context.putImageData(one, 0, 0);
			context.putImageData(two, one.width, 0);
			context.putImageData(marks, one.width * 2, 0);
			return [count, canvas.toDataURL("image/png")];
		},
		[a.toString("base64"), b.toString("base64")],
	);
	if (count > 0) {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, Buffer.from(url.split(",")[1], "base64"));
	}
	return count;
}

/** A long chat: until it shows, 300 pieces of a reply, 60 keys, and scrolling through it. */
async function speed(dir) {
	const chat = makeLongChat(250).map((message, index) => ({
		...message,
		ts: T + index,
		seq: index + 1,
		epoch: 1,
	}));
	const { page, close } = await openPage(dir, {
		...STATE,
		clineMessages: chat.slice(0, 1),
		turnState: { phase: "streaming", seq: 1 },
	});
	const result = await page.evaluate(
		async ([chat, reply]) => {
			const frame = () =>
				new Promise((resolve) =>
					requestAnimationFrame(() => setTimeout(resolve)),
				);
			const long = [];
			new PerformanceObserver((list) =>
				long.push(...list.getEntries().map((entry) => entry.duration)),
			).observe({ entryTypes: ["longtask"] });
			const timed = async (work) => {
				long.length = 0;
				const start = performance.now();
				const busy = (await work()) ?? 0;
				await frame();
				const total = performance.now() - start;
				await new Promise((resolve) => setTimeout(resolve, 200));
				return {
					total: Math.round(total),
					busy: Math.round(busy),
					long: long.length,
					worst: Math.round(Math.max(0, ...long)),
				};
			};
			const { arbor } = window;
			const opened = await timed(async () => {
				arbor.tell("subscribeToState", {
					stateJson: JSON.stringify({
						...arbor.state,
						stateVersion: 2,
						clineMessages: chat,
					}),
				});
				await frame();
				await frame();
			});
			const last = chat.length + 1;
			const pieces = async (call) => {
				let busy = 0;
				for (let i = 1; i <= 300; i++) {
					const start = performance.now();
					call(i);
					await new Promise((resolve) => setTimeout(resolve));
					busy += performance.now() - start;
					if (i % 4 === 0) await frame();
				}
				return busy;
			};
			const words = reply.repeat(8).split(/(?<= )/);
			const streamed = await timed(() =>
				pieces((i) =>
					arbor.tell("subscribeToPartialMessage", {
						ts: chat.at(-1).ts + 5,
						type: 1,
						say: 4,
						text: words.slice(0, i * 3).join(""),
						partial: true,
						seq: last + i,
						epoch: 1,
					}),
				),
			);
			return { opened, streamed, rows: document.querySelectorAll("*").length };
		},
		[chat, REPLY],
	);
	const session = await page.context().newCDPSession(page);
	await session.send("Performance.enable");
	const busy = async () =>
		Object.fromEntries(
			(await session.send("Performance.getMetrics")).metrics.map(
				({ name, value }) => [name, value],
			),
		);
	await input(page).focus();
	const before = await busy();
	await page.keyboard.type(
		"a made-up text of some sixty letters to see how the field does ".repeat(4),
	);
	const after = await busy();
	const spent = (name) => Math.round((after[name] - before[name]) * 1000);
	result.typed = {
		script: spent("ScriptDuration"),
		layout: spent("LayoutDuration") + spent("RecalcStyleDuration"),
		all: spent("TaskDuration"),
	};
	result.heap = Math.round(after.JSHeapUsedSize / 1e6);
	await close();
	return result;
}

fs.rmSync(path.join(OUT, "differs"), { recursive: true, force: true });
const results = [];
for (const dir of builds) results.push(await pictures(dir));
const { page } = await openPage(builds[0], STATE);
let bad = 0;
for (const [name] of SCREENS.filter(([name]) => name.includes(only))) {
	const [a, b] = results.map((result) => result[name]);
	const notes = [];
	for (const [index, result] of [a, b].filter(Boolean).entries()) {
		if (result.said.startsWith("FAILED"))
			notes.push(`${path.basename(builds[index])} ${result.said}`);
		if (result.complaints.length)
			notes.push(
				`${path.basename(builds[index])} complains: ${[...new Set(result.complaints)].slice(0, 2).join(" / ").slice(0, 260)}`,
			);
	}
	if (b) {
		const points = await differ(
			page,
			a.picture,
			b.picture,
			path.join(OUT, "differs", `${name}.png`),
		);
		if (points) notes.push(`${points} points differ`);
		if (a.text !== b.text) notes.push("the text differs");
		if (a.said !== b.said) notes.push(`"${a.said}" and "${b.said}"`);
	}
	if (notes.length) bad++;
	console.log(
		`${notes.length ? "✗" : "✓"} ${name}${a.said && !notes.length ? ` (${a.said.slice(0, 60)})` : ""}${notes.map((note) => `\n    ${note}`).join("")}`,
	);
}
console.log(
	`${Object.keys(results[0]).length - bad} of ${Object.keys(results[0]).length} screens fine`,
);
if (!picturesOnly && (!only || only === "speed")) {
	const runs = builds.map(() => []);
	for (let round = 0; round < 3; round++)
		for (const [index, dir] of builds.entries())
			runs[index].push(await speed(dir));
	const middle = (list) =>
		[...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
	for (const [index, dir] of builds.entries()) {
		const of = (pick) => middle(runs[index].map(pick));
		console.log(
			`${path.basename(dir)}: long chat shown in ${of((r) => r.opened.total)} ms (worst wait ${of((r) => r.opened.worst)}), 300 pieces ${of((r) => r.streamed.busy)} ms busy (${of((r) => r.streamed.long)} long waits, worst ${of((r) => r.streamed.worst)}), 252 keys ${of((r) => r.typed.all)} ms busy (scripts ${of((r) => r.typed.script)}, layout ${of((r) => r.typed.layout)}), memory ${of((r) => r.heap)} MB, ${of((r) => r.rows)} elements`,
		);
	}
}
await browser.close();
