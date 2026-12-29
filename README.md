<p align="center"><img src="src/vscode/icons/arbor.png" width="80" alt="Arbor" /></p>

<h1 align="center">Arbor</h1>

<p align="center">
<strong>The place where you manage your agents.</strong><br>
In VS Code, in a browser or in the terminal, with the models you choose, on your own computer if you like.
</p>

<p align="center">
<a href="#install"><strong>Install</strong></a>
&nbsp;·&nbsp;
<a href="#first-start"><strong>First start</strong></a>
&nbsp;·&nbsp;
<a href="docs/README.md"><strong>How it works</strong></a>
</p>

<p align="center"><img src="docs/pictures/sessions.png" width="800" alt="Arbor in VS Code. In the side bar the project Hat shop: one session waits for you, one works, and the others rest. Beside it the chat of the one that works, with a change to a page" />
<br><sub>The shop, the models and the numbers in these pictures are made up.</sub></p>

Whoever works for you needs a task, a place to work, limits, and somebody who looks at the result. An agent that writes code needs the same. With one agent, a chat is enough for that. With five, you have to see who works on what, who is stuck and who waits for you.

That is what Arbor is: a management interface for agents. Each one is a session with a folder, a model and limits of its own, and you see them all in one place.

| You want to know | Arbor shows it |
|---|---|
| Who works on what? | [Projects, sessions](#sessions-and-projects) and the [sub sessions](#sessions-that-start-sessions) they started |
| With which model? | [Each session has its own](#a-model-for-each), from forty providers or your own server |
| What may it do? | [You say how much it asks](#what-an-agent-may-do), and only you can change that |
| What did it do? | [Every step, every changed file](#what-it-did), and the way back |
| Who waits for me? | Those stand at the top of the list, and Arbor's icon counts them |

There is no account and no tracking. Chats, memory and keys stay on your computer. And there is not a single package of others in it: you can read all of Arbor.

[Install](#install) · [First start](#first-start) · [What agents work with](#what-agents-work-with) · [Command line](#command-line) · [License](#license)

## Sessions and projects

Give a project a name and a folder: its sessions work there and stand under it. Close a tab and its session goes on. A mark says how each one is: a ring turns while it works, an amber diamond waits for you.

<details>
<summary>More</summary>

- Write while it works. Your message goes in at the next step, and until then you can take it back.
- What waits for you comes to the top of the list, and Arbor's icon counts it.
- The same sessions are there in every window and in the terminal.

</details>

## Sessions that start sessions

Ask one model to let another look over its work, or to split a job among three cheaper ones.

<p align="center"><img src="docs/pictures/sub-sessions.png" width="800" alt="The chat Mend the cart. It has started the session Look at the change, whose report stands in the chat: the change is right" /></p>

<details>
<summary>More</summary>

- A sub session works in its own chat, which you can read and join. When it is done, its answer goes back by itself.
- It never may do more than the session that started it.
- There are limits on how many are started and how often they write, so they can't keep each other busy for ever.

</details>

## A model for each

A large model for the hard part, a small one of your own for the rest: model and thinking belong to the session. Change them in one, and no other one changes.

<details>
<summary>More</summary>

- Forty providers by name, and your own server: llama.cpp, LM Studio, Ollama, vLLM. A local model gets the same tools and the same care.
- The page *Use of models* has the tokens, the speeds and, where they are known, the prices, by day and by model.
- Long chats are made shorter for the model, never for you.

</details>

## What an agent may do

**Auto** asks before it changes something, and remembers your *Don't ask again*. **Bypass** asks only before something is gone for good or costs money. **Plan** changes nothing and shows you a plan first. Only you can choose Bypass, and it stays with that session until you take it back.

<p align="center"><img src="docs/pictures/question.png" width="800" alt="A question in a chat: Run this command? It shows the command, says that it pushes and to where, and offers Allow, Allow and don't ask again, and Reject" /></p>

<details>
<summary>More</summary>

- In Bypass it still asks before something is gone for good, such as an emptied database, and before it buys something.
- Arbor knows which uses of many programs only read (`git log`, `grep`, `docker ps`). They run without a question.
- No file is hidden from an agent. Searches leave out what `.gitignore` names, but it can read such a file by its path. Keys belong in the [vault](#a-vault).
- These are guards against a model's mistakes, not a wall. What they don't cover: [docs/asking.md](docs/asking.md#what-isnt-covered).

</details>

## What it did

Each step stands in the chat, with what it did and how long it took, and all that a session changed is there as before and after, file by file.

Before each message Arbor keeps your files as they are, apart from your own git history. Go back to any message with the files, the chat or both, and undo that if you didn't mean it.

<details>
<summary>More</summary>

- Only what that session did goes back. A file that you or another session changed too stays as it is, and the chat names it.
- Without git, Arbor can put back the files it changed with its own tools, not what a command did.
- What git ignores and files over 100 MB are not copied. Arbor asks before a command deletes something that has no copy.
- Deleted files go to the recycle bin. When it can't take one, you are asked.

</details>

## What agents work with

### A browser you share

The model opens your page, clicks through it, finds what broke and checks its own fix. You see the page live and can use it too.

<p align="center"><img src="docs/pictures/browser.png" width="800" alt="A chat and the browser side by side. The model has put two hats into the cart of a small shop, and the page shows them" /></p>

<details>
<summary>More</summary>

- It is your installed Chrome or Edge with a profile of its own, so your sign-ins stay out of it.
- After each step the model is told of errors in the console and requests that failed.
- Your own pages need no question. On other sites Arbor asks before it sends something, and each time before it may buy something.

</details>

### Memory

All that was said and done in your sessions can be searched, by you and by the model, in any language. It is one file on your computer, and you can switch it off.

<details>
<summary>More</summary>

- Search by project, session, days and kind, and open the session that a line came from.
- Of files that were read only the names are kept. Pictures and thinking are not.
- What the model finds there goes to its provider, like the rest of a chat.

</details>

### Connectors

Connectors are tools that agents use: a connector is a folder of small actions for a service, a device or a job that comes again. When one is missing, the model writes it, tests it and uses it at once, and every later session has it.

<details>
<summary>More</summary>

- A hundred connectors cost a chat nothing: the model looks for the one it needs.
- Each action brings its own guide, and none runs before its tests have passed.
- A guard can hold an action back until something else was done first. Only you can loosen it.
- A connector's code can do what any program can. The guards are there against mistakes.

</details>

### A vault

API keys, tokens and passwords are kept encrypted, each use is logged, and models see only their names.

<p align="center"><img src="docs/pictures/vault.png" width="800" alt="The page Vault with the names of secrets and who used them. One secret is open to be changed, its value hidden behind dots" /></p>

<details>
<summary>More</summary>

- The key to it is kept by your system: Windows' data protection, the macOS keychain or the Linux keyring.
- If a model needs a secret, it asks you to type it into the vault, not into the chat.
- A key typed into an MCP server's settings moves to the vault by itself.

</details>

### Pictures, speech and video

With a server that draws, speaks or films, the model makes these too. You see and hear them in the chat, and the files land in your project.

<p align="center"><img src="docs/pictures/media.png" width="800" alt="A chat in which the model has made a picture of a felt hat with autumn leaves, and a line of speech with a player" /></p>

<details>
<summary>More</summary>

- Any server with OpenAI's endpoints for pictures, sound and video will do. The model sees what each of its models can and chooses one.
- It can look at pictures and videos as well. If it can't see, another of your models tells it what is there.
- For video and most sounds, install [ffmpeg](https://ffmpeg.org).

</details>

### And more

- **MCP servers**, on your computer and on the web, in the form that other programs use. Exa's web search comes along and needs no key; at the start Arbor asks its server for its tools and tells it nothing but its own name and version.
- **Rules and skills:** a project's rules are in `AGENTS.md` and `CLAUDE.md`, its skills in `.arbor/skills`, a folder with a `SKILL.md` for each. Those in `.claude/skills` and `.agents/skills` are found too.
- **Hooks:** commands of yours that run by themselves, such as a formatter after each edit, or a check that refuses a command: [docs/hooks.md](docs/hooks.md).
- **Timers:** the model ends its turn and is woken at a time, or when a build, a file or an address changes.
- **Office files and PDFs** are read as text.
- **Every theme** of VS Code, high contrast too, and text from right to left.

## What it isn't

There are no bots for Slack, Telegram or other chat apps, on purpose. Agents need to be managed: you want to see them side by side, read what they changed and what a question is about before you say yes. A chat app is no good place for that.

## Install

> Version 5, which this page describes, has no release yet: build it from the source, as below. The releases so far are of the Arbor before it.

**VS Code** (1.101 or later): get the `.vsix` from the [latest release](https://github.com/Alihkhawaher/Arbor/releases/latest) or build it. Then choose *Install from VSIX...* in the menu of the Extensions view, or, with the file's own name:

```sh
code --install-extension arbor-VERSION.vsix
```

**From the source**, on Windows, Linux or macOS: clone it or unpack GitHub's ZIP, and in its folder:

```sh
bash arbor/setup-toolchain.sh
source arbor/env.sh && cd src
bun run build && bun vscode/pack.ts
```

`src/dist` then has the `.vsix` and the command line program.

- On Windows, do this in Git Bash, which comes with [Git](https://git-scm.com/downloads/win), not in PowerShell. Elsewhere, bash or zsh
  will do. It needs `curl` and `unzip`, which a bare Linux may not have.
- The first line loads Bun and Node into the folder `.tools`, and changes nothing else on your computer. In a clone it gets gitleaks
  too and sets that clone's `core.hooksPath`: from then on each commit there is looked through for secrets, and `src` for its rules.

## First start

1. Click Arbor's icon in the side bar. *Look at the Example*, there or in the command palette, shows a finished piece of work: a made-up hat shop with two bugs. It needs no model.
2. In *Settings*, add a provider: choose its name and paste your key, or type the address of your own server.
3. Click **+**, choose the model under the message box, and write what you want done.

<details>
<summary>You had an Arbor before version 5?</summary>

Your sessions, projects, providers, MCP servers, connectors and secrets come over at the first start. The old files stay as they are. If something couldn't be moved, Arbor says so and names the file with the list.

</details>

## Command line

The release has the extension alone; the command line program comes from a [build](#install). It is `arbor.mjs` in `src/dist`, and needs the files beside it and Node 22.13 or later (of Node 23, the 23.4). It shares sessions, providers and memory with the extension.

```sh
node arbor.mjs providers add              # once, unless the extension has done it
node arbor.mjs                            # a session in this folder
node arbor.mjs web                        # the pages you know from VS Code, in your browser
git diff | node arbor.mjs -p "Any mistakes in this?"
```

<details>
<summary>In scripts</summary>

`-p` runs one turn, prints the answer and ends with a number that says how it went. Nobody is there to ask, so what would ask is refused, unless you name it:

```sh
node arbor.mjs -p "Mend the failing test" --allow "npm test" --json
```

`--help` lists everything.

</details>

## License

You may use Arbor freely, at work too, and read, change and share its code. You may not use it to make a product that competes with it, not even a free one: [PolyForm Shield 1.0.0](LICENSE). What comes from others stands in [NOTICE](NOTICE).

To help: [CONTRIBUTING.md](CONTRIBUTING.md). A weakness in its safety: [SECURITY.md](SECURITY.md).
