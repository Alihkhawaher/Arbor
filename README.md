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
<a href="arbor/screenshots/arbor-showcase.mp4"><strong>Watch it work (4 min)</strong></a>
&nbsp;·&nbsp;
<a href="arbor/PLAN.md"><strong>How it works</strong></a>
</p>

<p align="center">
  <img src="arbor/screenshots/sessions.png" alt="The Sessions list: a project with its sessions, each with its provider's icon, and a badge counting the sub agents at work" />
</p>

## Install

Arbor is not on the Marketplace. Download the `.vsix` from the [latest release](https://github.com/Alihkhawaher/Arbor/releases/latest), then:

```
code --install-extension arbor-<version>.vsix
```

On a fresh install the walkthrough *Try Arbor's example* opens. Its example has two recorded tasks you can read before setting up a model.

## What it adds to Cline

| | |
|---|---|
| [Projects and sessions](#projects-and-sessions) | A tab per session, grouped by project and folder |
| [A model for every session](#a-model-for-every-session) | OpenRouter in one tab, your local server in the next |
| [Sessions that start sessions](#sessions-that-start-sessions) | One session hands work to another and gets the answer back |
| [A browser beside the chat](#a-browser-beside-the-chat) | The model drives the page you see, and reads its traffic |
| [A memory of every session](#a-memory-of-every-session) | The model can search everything done before |
| [Connectors that grow themselves](#connectors-that-grow-themselves) | The model writes and tests the tool it is missing |
| [A vault for your secrets](#a-vault-for-your-secrets) | Encrypted keys the model can use but never see |
| [Pictures, speech and video](#pictures-speech-and-video) | Made by your own server, played in the chat |
| [The example](#the-example) | A small shop with two bugs that shows all of this |
| [Also in Arbor](#also-in-arbor) | The smaller things, and the CLI |

## Projects and sessions

Give a project a name and a folder. Its sessions work in that folder and are listed under it, with their sub sessions below.

<details>
<summary>More</summary>

- Click **+** on a project for a new session there. Right-click any session to *Move to Project...*.
- Sessions keep running when you switch to another tab.
- *New Sub Task* (right-click a session) opens one in the same folder. It is listed under its parent and knows which session to report to.
- A session's name turns blue while it works, yellow when it waits for you and red when it fails.
- A number on a session counts its sub agents at work. Cline's sub agents are off by default; turn them on under *Features* in Settings.

<p align="center">
  <img src="arbor/screenshots/sessions-list.png" width="720" alt="Close-up: a project with 1 working, a session with the badge 1, and Claude, Gemini and local icons" />
</p>

</details>

## A model for every session

Click the model name in a chat to choose its provider and model. Only that session changes, and it keeps them after a reload.

<details>
<summary>More</summary>

- New sessions start with the model set in Settings, so an expensive choice doesn't spread by accident.
- Every session wears its provider's icon, in the list and on its tab: Claude, OpenRouter, OpenAI, Gemini, Cline, four tiles for an [Omni Server](#pictures-speech-and-video), a house for anything local (LM Studio, Ollama, or a server on your own network) and a cloud for the rest.

<p align="center">
  <img src="arbor/screenshots/session-model.png" width="720" alt="Model for this session: the provider and model of one chat" />
</p>

</details>

## Sessions that start sessions

Ask your Claude session for a second opinion from a local model, or to split a job across three cheaper ones.

<details>
<summary>More</summary>

- `start_session` opens a new session in its own tab, listed under the one that started it, on the provider and model it picks. `list_models` shows what you have set up.
- The new session sends what it found back with `send_to_session`, and the first carries on when the message arrives.
- Sessions can message any other session too, including ones running in the background.
- A session can start at most five others in ten minutes.

</details>

## A browser beside the chat

The globe button (*Arbor: Open Browser*) opens a real Chrome or Edge page in a pane. The model opens your page, clicks through it, finds what broke and checks its fix.

<p align="center">
  <img src="arbor/screenshots/browser-pane.png" width="620" alt="The Arbor Browser pane beside the chat, showing a made-up shop the model is testing" />
</p>

<details>
<summary>More</summary>

- **Control:** `browser_open` opens a page. `browser_act` clicks, types, presses keys, picks from lists, scrolls and reloads. `browser_run` runs JavaScript in the page. `browser_storage` reads and changes cookies (httpOnly too), local and session storage.
- **Traffic:** `browser_read` gives the page's text, a screenshot, the console, and every request with its status, time, headers and bodies.
- **Errors:** each answer ends with the console errors and failed requests since the model last looked.
- **Yours too:** click, type or go to an address in the pane at any time; the model sees what you did.
- The tools follow the *Use the browser* auto-approve switch. The browser has its own profile, apart from yours.
- Cline's old browser tool is archived in [`arbor/archive/cline-browser`](arbor/archive/cline-browser).

</details>

## A memory of every session

Say "like we did last week", and the model looks it up instead of asking you to repeat it. Everything stays in a file on your computer.

<details>
<summary>More</summary>

- Every turn of every session (what you said, the tool steps, the answer) goes into a local SQLite file, `~/.arbor/data/arbor/memory.db`. Past sessions are read in the background.
- `memory_search` finds words in all of it, in any language, and can filter by project, days, kind or session. `memory_read` opens one line whole, with the lines around it. Both only read, and are approved like file reads.
- Search it yourself: the bookshelf button above the Sessions list and on every chat tab (*Arbor: Search Session Memory*) opens it in a tab. Type to find what was said or done, with the session and date of each hit; or pick a session by date and project. Read any entry in full, and open the session it came from. The tab only looks.
- *Settings > Features > Session Memory* says whether it is on, how much it holds and its size, and opens the same tab.
- Tool results are clipped. The contents of files read whole, reasoning and pictures are never kept.
- The memory is a copy of your sessions. If you delete the file it is rebuilt, except for the browser requests in it.
- What the memory returns goes to the model you use, like the rest of the chat.
- Settings: `arbor.memory.enabled` (on), `arbor.memory.recordBrowser` (on: keep the browser pane's requests), `arbor.memory.startViewLines` (0: how many recent lines a new session sees without searching).

</details>

## Connectors that grow themselves

A connector is a folder of small actions the model can call: an API, a service, a device. When a task needs an action that doesn't exist, the model writes it, tests it and uses it in the same turn.

<details>
<summary>More</summary>

- The model gets seven tools, however many connectors there are: `connectors_find`, `connectors_guide`, `connectors_describe`, `connectors_read`, `connectors_act`, `connectors_status` and `connectors_test`.
- **Guides built in:** every action carries its own guide for the AI: when to use it, what it returns, its traps and an example. The guide comes with the call, so nothing depends on the model remembering a rules file. The first change through a connector in a session shows the guide before anything runs.
- **A spec, checked:** `connectors_test` runs a connector's tests and says what it still lacks of the spec.
- **Guards on what is dangerous:** the model is asked to put a guard on every action that could do harm, with the reason. A guard blocks the action, holds it until other steps are done first (look, back up, dry run), or checks for itself what must be true. Arbor enforces it in every session. Taking a guard away needs your yes.
- **Your rules:** one line each in `RULES.md` in your connectors folder, and every session gets them.
- **Permissions:** actions that only look follow your *read files* auto-approve switch. Actions that change something follow *execute commands*. A destructive action (delete, cancel, revoke) always asks you first.
- **Isolation:** each call runs in its own process with a time limit. A connector that fails to load shows its error in `connectors_status`, and the others keep working.
- **Secrets** come from the [vault](#a-vault-for-your-secrets). If an action repeats a secret word for word, Arbor removes it from the result, the error and the log.
- **One folder for all tasks:** connectors live in Arbor's own folder, not in your project, so every task can use them. Set `arbor.connectors.folder` to a folder you keep, such as a git repository, to share connectors across computers. A small example, *quick-checks*, is included.
- The spec is in [`apps/vscode/connectors/BUILD.md`](apps/vscode/connectors/BUILD.md).

</details>

## A vault for your secrets

API keys, tokens and passwords are kept encrypted, and every use is logged. The model sees their names, never their values.

<details>
<summary>More</summary>

- The vault is one SQLite file. Each secret is encrypted (AES-256-GCM) under a key in your computer's keychain, so the file alone opens nothing.
- The model can list names (`vault_list`) and ask you to add a secret (`vault_ask`), which you type in a password box.
- A name like `weather/api_key` is shared by every connector; a plain name belongs to one connector.
- The key button above the Sessions list opens the vault in a tab: search, add, rename, change or remove secrets, and see who used each one. A value stays hidden until you press **Show**, and that is logged too.
- Commands: *Arbor: Manage the Vault*, *Arbor: Add a Secret to the Vault*, *Arbor: Show the Vault's Log*.

<p align="center">
  <img src="arbor/screenshots/vault.png" width="720" alt="The vault's tab: made-up secrets in a list, one open with its value hidden, and who used it" />
</p>

</details>

## Pictures, speech and video

Point Arbor at a server that can draw, speak or film, and the results play in the chat. If it chats too, choose the provider *Omni Server*: one address for everything.

<p align="center">
  <a href="arbor/screenshots/arbor-showcase.mp4"><img src="arbor/screenshots/arbor-showcase.png" width="360" alt="Play the showcase: a fox put on a cabin's porch by an edit that took both pictures, shown in the chat (4:00, with sound)" /></a>
</p>

<details>
<summary>More</summary>

- The model can make or change a picture, turn text into speech, transcribe or translate sound, and make a video. It calls the server's `/images`, `/audio` and `/videos` endpoints with your provider's key.
- **Omni Server** is for a server that does chat and media behind one OpenAI-style address. Give it the address, and a key if there is one: its chat models fill the model list, and the AI finds its media models in the same list. It has its own address and key, so one session can use it while another uses an OpenAI Compatible server.
- The AI picks the model for each job: it lists the server's, sees what each does and which is loaded, and names one. A model you set yourself does the job when it names none.
- Each file lands in the session's `media` folder.
- If the server's model list says what each model does, there is nothing to set up. Otherwise, or to choose another, set the models under *Media models* in the Omni Server or OpenAI Compatible settings.
- The showcase above ran against a real server, with sound; its waits play 8× faster.

<p align="center">
  <img src="arbor/screenshots/media-picture.png" width="720" alt="The model changed a picture with edit_image; the chat draws it with a link to the file" />
</p>
<p align="center">
  <img src="arbor/screenshots/media-sound-video.png" width="720" alt="Speech with its player, a transcript, and a made video with its player" />
</p>
<p align="center">
  <img src="arbor/screenshots/media-settings.png" width="620" alt="The Media models settings: a picture model chosen from the server's list" />
</p>

</details>

## The example

*Arbor: Open the Example* adds a made-up hat shop with two bugs, and two recorded tasks that show how they were fixed and reviewed.

<details>
<summary>More</summary>

- The recorded tasks were written by hand and no model ran them, so opening them costs nothing.
- *Arbor: Run the Example* does it live with your model: it finds the bugs in the browser pane, fixes them, and starts a reviewer session that messages back.
- The example lives in Arbor's own storage. Each run starts from a fresh copy, and the earlier one is kept aside.

</details>

## Also in Arbor

- **Auto or Bypass, for each task:** beside Plan and Act. *Auto* asks before it acts, except for what your auto-approve switches allow. *Bypass* runs without asking. Only you can change it. Every new task begins in Auto (a sub task a task starts takes its parent's choice), and Bypass ends when VS Code closes. A task in Bypass is marked with ⚠ on its tab and in amber in the side bar, because AI can make mistakes.
- **Deletes go to the recycle bin:** the model has a tool for it, which first checks that the drive has a bin and that there is room in it. If the bin can't take a file, Arbor asks before it is gone for good. It never deletes a whole drive, your project's folder, your user folder, the system's folders or Arbor's own data.
- **What can't be taken back always asks,** in Bypass too: a command that may delete files or folders, write over a file, throw away work in git, empty a database or publish a package or release; a patch that deletes a file; a connector's destructive action; and an MCP tool its server marks as destructive. So does a change to Arbor's own settings. Arbor can't tell what a program it starts will do, and an MCP tool may not say.
- **Web search** through [Exa](https://exa.ai/mcp), set up as an MCP server with no key, at a free rate limit. The model's searches go to Exa without asking first; turn the server off under *MCP Servers* if you don't want that.
- **MCP servers:** a tool whose server says it only reads runs at once. Any other asks first, and you can tick *Don't ask again* for that tool. With *Use MCP servers* on, they all run without asking, except one its server marks as destructive. AI can make mistakes.
- **Files kept from the agent:** list them in a file called `.arborignore` in your project, written like a `.gitignore`. The agent's file tools, searches and media tools then refuse them, and so do commands such as `cat`, `grep` and `cp`. Only you can change the list, and a file you name with @ yourself is still sent. A `.clineignore` from Cline counts too. It is a rule for the agent, not a lock: a program it runs, or an MCP server, can still open any file.
- **Choose a session's folder** above the message box; its hooks come along.
- **Sessions that wake themselves up** when a long command, a sub agent or a timer finishes.
- **Photos, videos and sound** in the chat, within the limits your model's server reports. One the model makes with a script shows in its answer too.
- **Clickable file names** in answers, **Settings in their own tab**, and a refresh button for a server's model list.

<details>
<summary>The command line (CLI)</summary>

Cline's CLI on Arbor's engine; its command is `arbor`. It is not on npm: `npm i -g cline` installs Cline's own. For Windows x64, download the `.exe` from the [latest release](https://github.com/Alihkhawaher/Arbor/releases/latest). Elsewhere, build it from this repository:

```
bash arbor/setup-toolchain.sh
source arbor/env.sh
bun install && bun run build:sdk
cd apps/cli && bun script/build.ts --single
```

It lands in `apps/cli/dist/cli-<platform>/bin`. More in [`apps/cli/README.md`](apps/cli/README.md).

</details>

## Arbor and Cline

Arbor is not made by the Cline team. It installs next to Cline under its own name (`arbor.arbor`), with its own folder (`~/.arbor`) and its own Hub, so you can use both at the same time.

- **If you already use Cline**, Arbor copies your settings, keys, chats, skills and plugins from `~/.cline` the first time it starts. It changes nothing there. After that the two are separate: a chat or key you add in one does not show up in the other. A large folder takes a while; you see how far it is, and *Cancel* removes what was copied. A file that can't be read is left out, and the message says so; `~/.arbor/data/arbor/copied-from-cline.json` lists every one.
- **Schedules, automatic tasks and chat connectors are paused in the copy**, so nothing runs twice. Cline's schedules run only while Cline's Hub runs, and Arbor's only while Arbor's does (`arbor hub start`). To move a schedule, turn it off in Cline and on in Arbor: `arbor schedule resume <id>`, or, for one you made as a file, `enabled: true` in that file in `~/.arbor/cron`.
- **If you used an earlier Arbor from the command line**, its Hub may still be running on Cline's folder. The message after the copy says so. It goes on running Cline's schedules and chat connectors until you stop it with `cline hub stop`, end its process or restart the computer.
- **A copied chat keeps its checkpoints in common with Cline's.** They are git refs in your project, under the chat's id. If you go on with the same chat in both programs, each can replace the other's newer checkpoints; go on in one of them. Deleting a copied chat in Arbor leaves its checkpoints there; deleting it in Cline removes them for both.
- **If you signed in to an account with a browser** (ChatGPT, for example), the sign-in is copied too. Some services accept each saved sign-in only once, so after a while one of the two programs may be signed out. Sign in there again.
- **Still shared:** your global rules, workflows and hooks in `Documents/Cline`, skills in `~/.agents`, and what a project keeps in `.cline/` and `.clinerules`.
- **To choose another folder,** set the environment variable `CLINE_DIR` before you start VS Code or the CLI. Nothing is copied then. Don't give Arbor and Cline the same folder: only one of their Hubs can run there at a time. Variables for a single file or database (`CLINE_CRON_DB_PATH`, `CLINE_DB_DATA_DIR` and the like) count for both programs: what they point to stays shared, and nothing in it is paused.

Everything Cline 4.1.30 does (editing, commands, Plan and Act, rules, MCP servers) is described in [Cline's README](https://github.com/cline/cline/blob/v4.1.30/README.md). Cline's desktop app and JetBrains plugin are not part of Arbor, and neither is what needs Cline's own service: the account, ClinePass, cloud tasks and the Marketplace. They are archived in [`arbor/archive`](arbor/archive). Cline's models work with a Cline API key, for as long as Cline offers them.

**License.** Use Arbor freely, at work too, and read, change and share its code. What you may not do is use Arbor's own part to offer a product that competes with it, even a free one: that part has the [PolyForm Shield License 1.0.0](LICENSE). Cline's part stays under the [Apache License 2.0](LICENSE), © 2026 Cline Bot Inc. Versions up to 4.1.3002 were published under Apache 2.0 as a whole and stay so.
