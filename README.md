<p align="center">
  <img src="apps/vscode/assets/icons/arbor-color.svg" width="80" alt="Arbor" />
</p>

<h1 align="center">Arbor</h1>

<p align="center">
<strong>Many sessions, many models, one VS Code.</strong><br>
A fork of <a href="https://github.com/cline/cline">Cline</a> that runs your agents side by side, each in its own tab, with its own model.
</p>

<p align="center">
<a href="https://github.com/Alihkhawaher/Arbor/releases/latest"><strong>Download the latest .vsix</strong></a>
&nbsp;·&nbsp;
<a href="fork/PLAN.md"><strong>How it works</strong></a>
</p>

<p align="center">
  <img src="fork/screenshots/sessions.png" alt="The Sessions list: a project with its sessions, each with its provider's icon, and a badge counting the sub agents at work" />
</p>

### 🗂️ Projects: one folder, all its sessions

Give a project a name and a folder. Every session you start in it works in that folder and is listed under it, with its sub sessions nested below. Click **+** on a project for a new session there; right-click any session to *Move to Project...*.

### 🎛️ A model for every session

Put one session on OpenRouter, one on your local server and one on Claude. Click the model name in a chat to choose its provider and model, and only that session changes; it keeps them after a reload. New sessions start with the model set in Settings, so a pricey pick never spreads by accident.

<p align="center">
  <img src="fork/screenshots/session-model.png" width="720" alt="Model for this session: the provider and model of one chat" />
</p>

### 🤝 Sessions that start sessions

A session can hand work to another: `start_session` opens a new one in a tab of its own, listed under it, on the provider and model it picks (`list_models` shows what you have set up). Ask your Claude session to get a second opinion from a local model, or to split a job across three cheaper ones. Each new session sends what it found back with `send_to_session`, and the first carries on when the message arrives, without you passing notes between tabs.

### 🟢 See who runs where

Every session wears its provider's icon, in the list and on its tab: Claude, OpenRouter, OpenAI, Gemini, Cline, a house for anything local (LM Studio, Ollama, or a server on your own network) and a cloud for the rest.

### 🔢 Sub agents at a glance

A number on a session tells you how many of its sub agents are working right now. Its name turns blue while it works, yellow when it waits for you and red when it fails.

<p align="center">
  <img src="fork/screenshots/sessions-list.png" width="720" alt="Close-up: a project with 1 working, a session with the badge 1, and Claude, Gemini and local icons" />
</p>

### 🎨 Pictures, speech and video from your own server

Point Arbor at an OpenAI Compatible server that can draw, speak or film, and the model gets the tools for it: make or change a picture, turn text into speech, transcribe or translate sound, and make a video. They call the server's `/images`, `/audio` and `/videos` endpoints with your provider's key. Each file lands in the session's `media` folder and plays right in the chat.

<p align="center">
  <img src="fork/screenshots/media-picture.png" width="720" alt="The model changed a picture with edit_image; the chat draws it with a link to the file" />
</p>
<p align="center">
  <img src="fork/screenshots/media-sound-video.png" width="720" alt="Speech with its player, a transcript, and a made video with its player" />
</p>

Watch it work end to end against a real server, with sound: two pictures drawn live as they stream in, one edit that puts the fox from one into the other, English and Arabic speech, both transcribed, and a 5-second video playing in the chat. The waits run 8× faster.

<p align="center">
  <a href="fork/screenshots/arbor-showcase.mp4"><img src="fork/screenshots/arbor-showcase.png" width="360" alt="Play the showcase: a fox put on a cabin's porch by an edit that took both pictures, shown in the chat (4:00, with sound)" /></a>
</p>

Choose a model for each under *Media models* in the OpenAI Compatible settings, from the server's own list. A tool is offered only once its model is set.

<p align="center">
  <img src="fork/screenshots/media-settings.png" width="620" alt="The Media models settings: a picture model chosen from the server's list" />
</p>

### 🌐 A browser beside the chat

*Arbor: Open Browser* opens a real Chrome (or Edge) page in a pane beside the chat, and the model drives the same page you see. Build a web page, and the model opens it, clicks through it, finds what broke and checks its fix.

- **Full control:** `browser_open`; `browser_act` to click, type, press keys, pick from a list, tick a box, scroll, hover, go back, forward or reload; `browser_run` for any JavaScript in the page; `browser_storage` for cookies (httpOnly too), local and session storage.
- **It sees the traffic:** `browser_read` gives the page's text with numbered things to use, a screenshot (for models that see pictures), the console, every request with its status, time and size, and one request's headers and bodies.
- **Told what went wrong:** each answer ends with the console errors, uncaught errors and failed requests since the model last looked, so a broken button isn't missed.
- **Yours too:** click, type, scroll or go to an address in the pane at any time; the model sees what you did. The page is laid out at the pane's size, as in a browser window. While the model acts, the pane says so.
- The tools follow the *Use the browser* auto-approve switch. The browser keeps its own profile, apart from yours. Cline's old browser tool is archived in [`fork/archive/cline-browser`](fork/archive/cline-browser).

<p align="center">
  <img src="fork/screenshots/browser-pane.png" width="620" alt="The Arbor Browser pane beside the chat, showing a made-up shop the model is testing" />
</p>

### 🧠 A memory of every session

Arbor keeps every turn of every session (what you said, the tool steps, the answer) in a local SQLite file, and the model gets two read-only tools: `memory_search` finds words in all of it, newest first, and `memory_read` opens one line whole, with the lines around it. So when you say "like we did last week", the model looks it up instead of asking you to repeat it.

- **Search:** every word must appear; parts of words match, in any language, Arabic too (an FTS5 trigram index). Filters: project or folder, the last N days, kind (`user`, `steps`, `assistant`, `network`), one session.
- **Filled by itself:** past sessions are read in the background, newest first, a while after the first session starts; each turn is added when it ends, background sessions and sub agents too. The browser pane's requests can be kept as well (kind `network`).
- **Kept small and private:** tool results are clipped, a file a tool read whole is never kept (only that it was read), nor reasoning or pictures. Nothing leaves your computer. The file is `arbor/memory.db` in Cline's data folder; it is only a copy of the sessions, so deleting it costs a rebuild (and the browser requests).
- **No start view by default.** A new session gets no lines from other sessions (`arbor.memory.startViewLines`, default 0). Lines from other work are mostly noise for the task at hand, each would cost tokens in every request, and the tools' own description already tells the model to search. Set it to a few lines if you want the newest work of the same folder shown; they go in the tool's description, never the system prompt, so the prompt cache stays intact.
- Settings: `arbor.memory.enabled` (on), `arbor.memory.startViewLines` (0), `arbor.memory.recordBrowser` (on). The tools are approved like file reads.

### 🔌 Connectors that grow themselves

A connector is a folder of small actions the model can call: an API, a service, a device, a sum you need again. The
model gets seven tools, whatever the number of connectors: `connectors_find`, `connectors_guide`,
`connectors_describe`, `connectors_read`, `connectors_act`, `connectors_status` and `connectors_test`. When a task
needs something no connector does, the model adds it in the same turn: it writes the action and a test with its file
tools, runs the test, then calls the action. The next call already sees it. There's no list to edit and nothing to
restart.

- **The permission line.** Actions that only look go through `connectors_read`, which follows your *read files*
  auto-approve switch. Actions that change something go through `connectors_act`, which follows *execute commands*.
  A destructive action (delete, cancel, revoke) always asks you first.
- **Safe to run.** Each call runs in a child process of its own, with a time limit. A connector that fails to load
  shows its error in `connectors_status`, and the others keep working.
- **Secrets stay secret.** An action asks for an API key by name, and you type it in a password box. It's kept in
  Arbor's vault (below). If an action echoes a secret Arbor handed it, word for word, Arbor
  removes it from the result, the error and the log. Each call is logged to a file per
  day, with the argument names but never their values.
- **Your folder.** The connectors live in Arbor's storage by default, starting with a bundled read-only example,
  *quick-checks* (the time in any zone, and whether a web address answers). Set `arbor.connectors.folder` to a
  folder you keep, such as a git repository, to share them across computers. A connector's data and settings stay
  in Arbor's storage, outside that folder. The format is in
  [`apps/vscode/connectors/BUILD.md`](apps/vscode/connectors/BUILD.md).

### 🔐 A vault for your secrets

API keys, tokens and passwords live in Arbor's vault: one SQLite file, each secret encrypted (AES-256-GCM) under a key in your computer's keychain, so the file alone opens nothing. Every use is logged: which connector action, from which session, and when (*Arbor: Show the Vault's Log*).

- **The model never sees a value.** It sees the names (`vault_list`) and can ask you to add one (`vault_ask`): you type it in a password box.
- **Connectors use it.** An action asks for a secret by name; a name like `weather/api_key` is shared by every connector, a plain one is the connector's own.
- *Arbor: Add a Secret to the Vault*, *Arbor: Manage the Vault* (change or remove one).

### 🧪 Try the example

On a fresh install, the walkthrough *Try Arbor's example* opens. **Run the Example** starts a session on a made-up hat shop with two bugs: it opens the shop in the browser pane, finds and fixes the bugs, starts a reviewer session on another model, and answers you once the reviewer messages it back. The example lives in Arbor's own storage, as the project *Arbor example*; each run starts from a fresh copy.

### Also in Arbor

- **A tab per session.** Sessions keep running when you switch away; jump between them from the Sessions list.
- **Sub tasks.** Right-click a session, *New Sub Task*: it opens in the same folder, is listed under its parent and knows which session to report to.
- **Choose a session's folder** above the message box; its hooks come along.
- **Talk to any session**, including ones running in the background; sessions can message each other too.
- **Sessions that wake themselves up** when a long command, a sub agent or a timer they wait for finishes.
- **Photos, videos and sound** in the chat, within the limits your model's server reports.
- **Clickable file names** in answers, **Settings in their own tab**, and a refresh button for a server's model list.

Arbor is not made by the Cline team. It installs next to Cline under its own name (`arbor.arbor`), but both use the same data folder, so run one at a time. Licensed Apache 2.0, like Cline. Cline's own README follows.

---

<p align="center">
  <img src="assets/icons/icon.png" width="80" alt="Cline" />
</p>

<h1 align="center">Cline</h1>

<p align="center">
The open source coding agent in your IDE, terminal, & desktop!
</p>

<div align="center">

<div align="center">
<table>
<tbody>
<td align="center">
<a href="https://docs.cline.bot" target="_blank"><strong>Docs</strong></a>
</td>
<td align="center">
<a href="https://discord.gg/cline" target="_blank"><strong>Discord</strong></a>
</td>
<td align="center">
<a href="https://www.reddit.com/r/cline/" target="_blank"><strong>r/cline</strong></a>
</td>
<td align="center">
<a href="https://github.com/cline/cline/discussions/categories/feature-requests?discussions_q=is%3Aopen+category%3A%22Feature+Requests%22+sort%3Atop" target="_blank"><strong>Feature Requests</strong></a>
</td>
<td align="center">
<a href="https://cline.bot/join-us" target="_blank"><strong>Join us!</strong></a>
</td>
</tbody>
</table>
</div>

</div>

<br>

<div align="center">
<table>
<tr>
<td align="center" width="50%">

### CLI (Arbor)

Cline's CLI on Arbor's engine. Not on npm:
`npm i -g cline` installs Cline's own.
Windows x64: <a href="https://github.com/Alihkhawaher/Arbor/releases/latest">download the .exe</a> from the latest release.
Elsewhere, build it from this repo:

```
bash fork/setup-toolchain.sh
source fork/env.sh
bun install && bun run build:sdk
cd apps/cli && bun script/build.ts --single
```

It lands in `apps/cli/dist/cli-<platform>/bin`.
Its command is `arbor`.
<a href="./apps/cli/README.md">Learn more</a>
<br><br>

</td>
<td align="center" width="50%">

### Desktop App (Cline's)

Not part of Arbor: this is Cline's own app.
Cline as a native app for macOS and Windows.
Run agent sessions in any folder, schedule
routines, and manage models, plugins, and MCP servers.

<a href="https://cline.bot/desktop">Download for macOS and Windows</a>
<br><br>

</td>
</tr>
<tr>
<td align="center" width="50%">

### VS Code Extension (Arbor)

Sessions in tabs, projects, a model per session.
Not on the Marketplace: download the `.vsix`
from the latest release, then:

```
code --install-extension arbor-<version>.vsix
```

<a href="https://github.com/Alihkhawaher/Arbor/releases/latest">Download from Releases</a>
<br><br>

</td>
<td align="center" width="50%">

### JetBrains Plugin (Cline's)

Not part of Arbor: this is Cline's own plugin.
The same Cline experience in IntelliJ IDEA,
PyCharm, WebStorm, GoLand, and the rest of
the JetBrains family.

<a href="https://plugins.jetbrains.com/plugin/28247-cline">Install from JetBrains Marketplace</a>
<br><br>

</td>
</tr>
</table>
</div>

<div align="center">
<table>
<tr>
<td align="center">

### SDK

Build your own AI agents and integrations powered by the same engine that runs the CLI, desktop app, VS Code extension, and JetBrains plugin. Custom tools, multi-agent teams, connectors, scheduled automations, and more.

```
npm install @cline/sdk
```

<a href="https://docs.cline.bot/cline-sdk/overview">Documentation</a>
<br><br>

</td>
</tr>
</table>
</div>

---

## Index

| Product | Description | Location | CHANGELOG |
|---------|------------|--------------|--------------|
| **SDK** | Node.js programmatic agent API and extension exports. | [`sdk/`](https://github.com/cline/cline/tree/main/sdk) | [CHANGELOG.md](https://github.com/cline/cline/blob/main/sdk/CHANGELOG.md) |
| **CLI** | Terminal UI, headless mode, shell commands, and CLI-specific flows. | [`apps/cli/`](https://github.com/cline/cline/tree/main/apps/cli) | [CHANGELOG.md](https://github.com/cline/cline/blob/main/apps/cli/CHANGELOG.md) |
| **VS Code Extension** | The Marketplace extension and extension host integration. | [`apps/vscode/`](https://github.com/cline/cline/tree/main/apps/vscode) | [CHANGELOG.md](https://github.com/cline/cline/blob/main/CHANGELOG.md) |
| **Desktop App** | Native macOS and Windows app (Tauri shell, Bun sidecar, Next.js UI). | [`apps/examples/desktop-app/`](https://github.com/cline/cline/tree/main/apps/examples/desktop-app) | [CHANGELOG.md](https://github.com/cline/cline/blob/main/apps/examples/desktop-app/CHANGELOG.md) |
| **JetBrains Plugin** | JetBrains-hosted client that talks to the shared agent core. | Currently we are not open-sourcing JetBrains plugins | - |
| **Docs site** | Public documentation pages. | [`docs/`](https://docs.cline.bot/) | - |

## Edits Code Across Your Project

Cline reads your project structure, understands the relationships between files, and makes coordinated changes across your codebase. It monitors linter and compiler errors as it works, fixing issues like missing imports, type mismatches, and syntax errors before you even see them. In VS Code and JetBrains, every edit shows up as a diff you can review, modify, or revert. All changes are tracked with checkpoints, so you can easily undo the agent's work.

## Runs Bash Commands

Cline executes commands directly in your terminal and watches the output in real time. Install packages, run build scripts, execute tests, deploy applications, manage databases. For long-running processes like dev servers, Cline continues working in the background and reacts to new output as it appears, catching compile errors, test failures, and server crashes as they happen.

## Plan and Act

Toggle between Plan mode and Act mode. In Plan mode, Cline explores your codebase, asks clarifying questions, and lays out a strategy. Once you're aligned, switch to Act mode and Cline executes the plan. Every file edit and terminal command requires your approval, so you stay in control of what actually changes. Or toggle auto-approve and let Cline run autonomously.

## Rules and Skills

Define project-specific rules in `.clinerules` files that guide how Cline works in your codebase: coding standards, architecture conventions, deployment procedures, testing requirements. Rules are picked up automatically by the CLI, VS Code extension, and JetBrains plugin. Use skills to let the model load specific rules when needed.

## Works With Every Model

Cline is not locked to a single AI provider. Use whichever model fits your workflow:

| Provider | Models |
|----------|--------|
| Anthropic | Claude Opus, Sonnet, Haiku |
| OpenAI | GPT series models |
| Google | Gemini series models |
| OpenRouter | 200+ models from any provider |
| Vercel AI Gateway | Route to many providers through one gateway |
| AWS Bedrock | Claude, Llama, and more |
| Azure / GCP Vertex | All hosted models |
| Cerebras / Groq | Fast inference models |
| Ollama / LM Studio | Run local models on your machine |
| Any OpenAI-compatible API | Self-hosted or third-party endpoints |

## Extend With Plugins or MCP Servers

Extend Cline's capabilities with plugins. Using the SDK, register tools and lifecycle hooks programmatically through the plugin system for logging, auditing, policy enforcement, or adding domain-specific capabilities. Simple plugin example below.

```typescript
import { Agent, createTool } from "@cline/sdk"

const deployTool = createTool({
  name: "deploy",
  description: "Deploy the current branch to staging.",
  inputSchema: { type: "object", properties: { env: { type: "string" } }, required: ["env"] },
  execute: async (input) => {
    // your deployment logic
  },
})

const agent = new Agent({ tools: [deployTool], /* ... */ })
```
...or use [MCPs](https://github.com/modelcontextprotocol) to connect to databases, query APIs, manage cloud infrastructure, and interact with external systems. Use [community-built servers](https://github.com/modelcontextprotocol/servers) or ask Cline to create custom tools on the fly. In the CLI, manage servers with `cline mcp`.

## Multi-Agent Teams

Coordinate multiple agents working together on complex tasks. A coordinator agent breaks the work into subtasks and delegates to specialist agents, each with their own tools and context. Team state persists across sessions so you can pick up where you left off.

```bash
cline --team-name auth-sprint "Plan and implement user authentication with tests"
```

## Scheduled Agents

Run agents on cron schedules for recurring automations. Daily PR summaries, weekly dependency checks, codebase health reports. Schedules persist across restarts and run independently of any terminal session.

```bash
cline schedule create "PR summary" \
  --cron "0 9 * * MON-FRI" \
  --prompt "List all open PRs and their review status" \
  --workspace /path/to/repo
```

## Connect to Slack, Telegram, Discord, and More

Chat with your agent from any messaging platform: Telegram, Slack, Discord, Google Chat, WhatsApp, and Linear. Each conversation thread maps to an agent session with full context. Set up access control to restrict who can interact with your agent.

```bash
# Connect to Telegram
cline connect telegram -k $BOT_TOKEN
# Connect to Slack through webhook
cline connect slack --bot-token $SLACK_TOKEN --signing-secret $SECRET --base-url $URL
# Connect to Slack using socket mode
cline connect slack --bot-token $SLACK_TOKEN --app-token $SLACK_APP_TOKEN
```

## Headless CLI for CI/CD

Run Cline with zero interaction for scripting and automation. Pipe input, get JSON output, chain commands, integrate into CI/CD pipelines.

```bash
cline "Run tests and fix any failures"
git diff origin/main | cline "Review these changes for issues"
cline --json "List all TODO comments" | jq -r 'select(.type == "agent_event" and .event.text) | .event.text'
```

## Contributing

Start with the [Contributing Guide](CONTRIBUTING.md). Join our [Discord](https://discord.gg/cline) and head to the `#contributors` channel to connect with other contributors. Check our [careers page](https://cline.bot/join-us) for full-time roles.

## License

[Apache 2.0 © 2026 Cline Bot Inc.](./LICENSE)
