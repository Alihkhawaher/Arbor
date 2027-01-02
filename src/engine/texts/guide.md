# Arbor's guide

You write what you want done, and agents do it in your folders. This page says how to set Arbor up and how to get the most out of it.

- **Is this your first day?** Go on with *The first time*, right below.
- **Do you have a model already?** Press the card *Learn Arbor* on the page of a new session. Later it is the first of the *Ideas to start with* there: *Start here: learn Arbor*. An agent goes through this guide with you, step by step.
- **Do you look for something?** The headings are in the order in which one needs them.

## The first time

Arbor itself doesn't think. A **model** does, and it runs on a server: at a provider, or on your own computer. So the first thing to do is to connect one. Press *New session*: until there is a model, you see the page *Connect your model*.

**1. Choose where your model comes from.**

- *You pay for Claude or ChatGPT by the month.* Choose Anthropic or OpenAI and press *Use your Claude subscription* or *Use your ChatGPT subscription*. The program of that provider, Claude Code or Codex, has to be on this computer. If it isn't, Arbor says what to install. Then Arbor asks which account it is to use: the one that the program is signed in to, or another one that you sign in to in your browser.
- *You have a key*, from OpenRouter, OpenAI, Anthropic, Google and others. Choose the provider and paste the key into its field. *Get a key* leads to the provider's page for it. With a key you mostly pay for what you use.
- *You want it free and at home.* Install LM Studio, Ollama or llama.cpp, load a model that can use tools, and start its server there. Then give Arbor its address:

| Program | Its usual address |
|---|---|
| LM Studio | `http://localhost:1234` |
| Ollama | `http://localhost:11434` |
| llama.cpp | `http://localhost:8080` |

**2. Choose the model.** When the server answers, its models are in the list. New sessions begin with the one you take. You can change that at any time.

Web search and the folder for new sessions stand on the same page. Both are chosen already, so change them only if you want to. Each new session gets a folder of its own in that one; a session in a project works in the project's.

**3. Begin.** Press the card *Learn Arbor* or another one, or write what you want into the message box and press Enter.

**When it doesn't connect**, the reason stands below the fields:

- Nothing answers at that address: the server isn't started, or it uses another port. Look into its own window.
- The key isn't accepted: copy it again, all of it, without a space at its ends.
- The list stays empty: load a model in the server's program first.

You'd rather look before you connect anything? *Look at a finished session* shows a whole piece of work and needs no model.

## Find your way

- **The side bar**, behind Arbor's icon: *New session*, *Schedules*, *Browser*, *Files* and *History*, then your projects with their sessions. What waits for you is on top.
- **The icons below it**: settings, vault, connectors, session memory, use of models. The version at their end opens *What's new*, and from there *Read the guide* brings you back to this page.
- **The chat** in the middle. A line stands for each part of the work: press on it to see the steps.
- **The message box**: Enter sends, Shift+Enter begins a new line. Paste a picture or drop a file into it. `@` names a file, `/` lists skills and commands, `/help` explains them.
- **Around the box** you choose the folder, the model, how much it thinks, *Plan* or *Act*, and what it may do without asking. All of it holds for this session alone.
- **How much the chat shows** stands under it: *Simple* for the answers, *Steps* for a line each, *Everything* for all.

In VS Code all of this is in the command list, too (F1, then type "Arbor"). Ctrl+Alt+] and Ctrl+Alt+[ go to the next and to the previous session. In a browser it is the same Arbor: `arbor web`.

## Models and providers

You can have several providers side by side, and each session its own model.

- **Another provider**: Settings, *Providers*, *Add one*.
- **Another model for this session**: its name at the message box. You can change it in the middle of a chat.
- **The model for new sessions**: Settings, *Models*, *Model for new sessions*. Left empty, it is the one you chose last.
- **How much it thinks**: beside the model's name, with the levels that this model has. More takes longer and costs more, and helps with hard things.
- **Pictures, speech and video** work as soon as a provider of yours has models for them.

A key belongs into the field for it, never into a chat. It is kept in the vault.

## Sessions

A session is one chat about one thing, in one folder.

- **A new subject, a new session.** A short chat is cheaper, faster and less confused than one about ten things.
- **Several at once** is what Arbor is made for. Begin one, and go on with the next while it works.
- **Its mark** says how it is: a ring turns while it works, a full diamond waits for you, a cross has failed.
- **Write while it works.** Your message is read at its next step. The square button or Esc stops it.
- **By the right mouse button** on a session: rename it, move it to a project, begin a sub session, save it as a file, delete it.
- **When a chat gets long**, its older part is put away: as a summary, or it slides out. A press on the bar beside the send button shows how full it is, and there you choose from where on, and how much stays.

**What a good request has:** where (the file, the folder), what should be there at the end, and how one sees that it is right. "Look at the invoices" makes the model guess. "Put date and sum of each PDF in `invoices/` into `invoices.csv`, and add up the sums a second way" doesn't.

## Projects

A project is a folder with a name. Its sessions stand together in the side bar and work on the same files.

- **Make one** by the button at *Projects*: choose the folder, then its name.
- **Begin a session in it** by the plus on its row.
- **Move a session there** by the right mouse button, *Move to a project*. It goes on in the folder it has.
- **Take it away** by its menu. That only removes the name: folder, files and sessions stay.

**What every session there should know** goes into a file `AGENTS.md` in the project's folder: how to test, how to write, what to leave alone. An agent writes your decisions there by itself, such as "never do that". What holds for all your projects goes into Settings, *Rules*.

## What an agent may do

You set this at the message box, for each session. A model can't change it.

- **Auto**, how each session begins: it reads on its own, and asks before it changes a file or runs a command.
- **Bypass**: it works without asking, but for what would be gone for good. Take it when you know the task and want to do something else meanwhile.
- **Secure**: it stays in its folder, without the vault, connectors and your own network. Take it for files from somebody you don't know.

**When it asks**, you see all of the command or the change. *Allow*, or *Reject*, or *Don't ask again* for this kind. What you type into the message box meanwhile rejects it and tells the model why.

**Plan or Act.** In *Plan* the model reads and thinks, and changes nothing. For large work: let it plan first, talk it over, then switch to *Act*.

**Going back.** From each of your messages you can go back to how it was before it: the chat and the files, or only the chat. `/rewind` does it, too. You read first what doesn't come back, and you can undo it.

## Agents that work together

An agent can begin others. A **sub session** has a task, a chat and, if you like, a model of its own. Its answer comes back to the session that began it, by itself.

**Just ask for it:**

- "Begin a session for each of these three folders, and put together what they find."
- "When you are done, let a new session check it that knows nothing of our talk."
- "Leave the simple parts to the small model."

**Begin one yourself**: right mouse button on a session, *New sub session*.

**What to know:**

- A sub session sees only what it is told, not the chat above it.
- It may do as much as the one that began it, or less.
- Two agents on the same file get in each other's way. Give each its own.
- On a server of your own they share its speed.
- All stand in the side bar below their parent. Open one, read along, write into it.

**A stronger model for advice**: `/advisor` and a question. Your agent writes it out so that it can be understood by itself, and the other model gets that and nothing else: no files, no tools, no chat. Which one it is, you choose once; the settings have it, too. So a small model at home does the work, and a large one helps where it is stuck. The task *Ask a stronger model* shows it.

## The web

- **Search** works without an account. *Web search* in the settings is *Off*, *Basic* or *Full*: *Basic* searches, *Full* reads the pages it finds, too.
- **The browser** opens for a session when it needs a page. You see it live on the page *Browser*, or by *Open the browser beside this chat*, and can click and type there at any time.
- **Sound** is off until you turn it on in the browser's bar, for one page.
- **Ads and trackers** are left out. The shield in the bar says how many. When a site doesn't work so, press the shield and *Let in for this site*. Rules of your own: Settings, *Browser rules*.

## Passwords and keys

The **vault** keeps sign-ins, keys, cards and notes. A model reads the names of the entries, never what is in them. Arbor fills them in where they belong, and the vault lists who used what. If you have Arbor's Windows app too, *Sync* on the vault's page brings the two together; nothing goes over until you say yes in that app.

- For what matters most, switch on *Ask me each time* in the entry.
- Never type a password into a chat. When one is missing, Arbor asks for it in a field of its own.

## More tools

- **Connectors**: small tools that an agent writes for you, for a service or a site you use often. The task *Turn a website into a connector* teaches it.
- **MCP servers**: tools that others made. Settings, *MCP servers*.
- **Skills**: instructions for a kind of work, that a model reads when it needs them, in `.arbor/skills` of a project or for all.
- **Schedules**: work that begins by itself, such as "every Monday at eight".
- **Hooks**: commands of your own before or after a step of the agent.

## Keep an eye on it

- **Notifications**, the bell: what happened while you looked elsewhere, what is done, what failed, what waits. *See all* opens the page with the older ones.
- **History**: what each session did, day by day, with a way back for single files.
- **Use of models**: how much each model read and wrote, and what it cost.
- **Session memory**: search in everything that was said and done.

## What stays with you

Chats, settings and the vault are in the folder `.arbor` in your home folder. The model's provider gets the chat, and a page or service gets what you send it. Nobody counts what you do. Before a project goes to a public place, and before a question goes to an adviser, Arbor looks for keys and private data in it. You can look yourself: *Look for private things* in the project's menu.
