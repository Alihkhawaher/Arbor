# The programs

One page and one engine, put together in two ways. Both work on the same folder, also at the same time.

## In VS Code

- **The side bar** is a page like the others, behind Arbor's icon: the main screens, then the projects with their sessions, and what each
  of them does. A press opens a tab. VS Code keeps the page while another view is shown, so it is there at once when you come back, for
  about 40 MB in each window that opened it. You can put it elsewhere, such as into the second side bar.
- **The number on Arbor's icon** counts the sessions that wait for you, also while the side bar is closed and before it was ever opened. If
  you put the view elsewhere by itself, the number comes there once you have opened it.
- **Commands:** *New Session*, *Go to Session...*, *Next Session* and *Previous Session* (Ctrl+Alt+] and Ctrl+Alt+[) work without the side
  bar, in its order. *Rename Session...*, *Move Session to Project...* and *Delete Session...* are for the session whose tab is in front.
- **A tab** for each session, and for the settings, the schedules, the vault, the memory, the connectors, the browser and the use of
  models. After a restart they are there again, with what was typed and not sent, and each has still one tab. The one in front is marked in the side bar.
- **From the editor:** selected text, files, a problem ("Fix with Arbor") and the terminal's text go into the message box of the
  session that was in front last.
- **The spelling in the message box** is checked on Windows, by the checker that comes with it: a wavy line stands under what it doesn't
  know. A right click on such a word has what may be meant, *Add to the dictionary* (Windows' own, which other programs ask, too) and
  *Ignore*, until VS Code is closed. Arabic words are checked as Arabic ones, others in the first of your Windows languages with their
  letters. The word you are typing is left alone, and so are code, addresses, paths, names after `@` and `/`, and words with digits, `_` or
  capitals inside. Nothing leaves the computer. A program of about 100 MB stays for it from the first word until the last tab is closed.
  *Settings > Look > Check the spelling* switches it off, and so does Windows' own *Highlight misspelled words*. On macOS and Linux
  nothing is checked; in `arbor web` the browser does it in its own way.
- **Files** named in a chat open beside it. What a session changed is shown as before and after in VS Code's own view.
- **A file on another computer** (`\\server\...`) that a chat names is never looked at by itself, as Windows would sign the user in there.
  A click on one asks first and names the whole path. The user's own folders there, a session's, a project's or one that is open, work
  like any other. On Linux and macOS a path never leads there by its name.
- **A chat is saved as a file** where VS Code's own box says, whole or not at all.
- **The first start** opens a short walkthrough around the example, unless a page of Arbor is open in a tab by then: it covers none and
  doesn't come later, as the side bar has *Look at the example*. The page *Connect your model* needs two things, a server and one of its
  models. Web search (*Off*, *Basic* or *Full*, *Full* at first) and the folder for new sessions stand below them, chosen already; both are in
  the settings, too, as is the adviser's model, one for all sessions. Who had an Arbor before version 5 finds its sessions, projects,
  providers, MCP servers, connectors, schedules and secrets here; the old files stay where they are, unchanged. One message says what
  came, what stayed behind and why.
- **Schedules of that Arbor** come over switched off, as it may still run beside this one and would start them too. Those that ran at
  an event, or say no time or folder that can be used, stay. A system prompt of one's own stays too, as it speaks of tools that are gone:
  the message says where it is. One that names no mode comes in Plan mode.
- **Who came with 5.0.0 or 5.0.1** gets these schedules once, too, and a word on what those versions passed over: a system prompt, the
  old tasks, sign-ins of the old browser that didn't come, where the connectors are now and what was copied with them for nothing.
  Links in copied skills and connectors become what is behind them. Nothing that was deleted since comes back, and nothing is
  written over.
- **What is broken or gone for good**, such as a chat that was cut off, a project without its folder or an MCP server without an
  address, is named once and stays behind. What may work later, such as a file that is in use, is tried again at each start.
- **Connectors** are copied, each folder with a `connector.json`, and the old folder is no longer read. A `.env`, `node_modules` and a Python
  environment in them stay behind; the message says so and what to do.
- A page gets nothing from the internet and runs no code but Arbor's.

## The side bar

`arbor web` has it beside every page.

- **One thing that scrolls:** New session, Schedules, Browser, Files and History, then the projects with their sessions. The field that
  finds a session stays above it, and the small icons stay under it: settings, vault, connectors, session memory, use of models.
- **The bell** beside that field has the number of what is new: a session that finished, failed or waits for you, a schedule that failed. The
  newest is on top; the same thing again and again is one row that says how often, and since when. A press goes to the session or the
  schedules. Once the list was open, or the session itself in front, the number is gone; a row leaves the list when there is
  nothing to do about it any more. It makes no sound and opens no window, in VS Code neither.
- **The version** at the end of the small icons leads to *What's new*: a short list for each version with New, Better and Fixed, which comes with
  the package and needs no internet. After an update the bell has one row that leads there, once; a new user gets none. *Arbor: What's New* in VS
  Code and `arbor news` in the terminal show the same. At the foot of the page stands Technlov, with links to its site and its mail. A package whose version has no line there can't be made.
- **The guide** opens with *Read the guide*, on the page *Connect your model* and on *What's new*, or as *Arbor: Read the Guide* in VS Code. It comes
  with the package, so it can be read before there is a model.
- **All notifications** (*See all*, or *Arbor: Notifications* in VS Code) stand on a page of their own, by day, with those that are settled. Words, the
  kind, the project, the time and *New* narrow them. The terminal has no bell: it shows one session, and that says all of it itself.
- **Under Schedules** stand four at most: those that run now, then the next ones with their times. The arrow folds them.
- **Under Projects** a line says how many sessions wait for you and how many work. A press goes to the one; of several it lists what each
  wants, the longest wait on top.
- **In a project** comes first what waits for you, then what works, then what was used last. Six at rest are shown, and "14 older" opens the
  others. A session counts as the most urgent of its sub sessions. At its end a row says what is wanted (Allow, Asks, Needs), how fast it
  writes, or when it was used last.
- **Small before the time** stand how many sub sessions work inside, a flash for Bypass, and the provider's icon where you have several. What waits inside of a folded one takes
  the place of the time. In a narrow side bar the last two go. The hint on a name says its whole folder, its model with the
  provider, and when it was used last; on a project, its folder.
- **A project** is made by the button at *Projects*: first its folder, then its name. Its menu renames it and gives it another folder for
  its new sessions. *Move to a project* in a session's menu makes a new one, too.
- **Before the first session** there are *New session* and *Look at the example*, a finished one that needs no model.
- **When `projects.json` or `providers.json` can't be read,** a line over the rows names the file until it is mended. All sessions still stand there.
- **Sub sessions and jobs** (commands left running, timers) stand under their session, open while one of them has something to say.
- **A folded project** still says how many wait and work in it, and shows the session in front.
- **Nothing folds by itself.** What you fold or open stays so, also after a restart.
- **The session in front** is brought into sight when it opens, and not again while you scroll elsewhere.
- **Keys:** up, down, Home, End, a page and the first letters of a name go through the rows; left and right fold and open, or go to the parent; Enter
  opens, F2 renames, Delete deletes after a question. The menu key has everything else. In VS Code *Focus on Arbor View* puts the keyboard on a row,
  the one of the session in front at first. After a press on a session its chat has the keyboard and keeps it.
- **What comes late takes the keyboard from no other window or tab:** a dialog that opens or closes after an answer, a slow folder, the list of
  sessions, a page that begins in its search and is there only when you have gone on, or one that an agent opens while you type in the chat.

## `arbor web`

The same page in a browser, served by the command line program. Only this computer reaches it, by an address with a secret word in
it that changes at every start. Other sites that are open in the same browser get nothing. A chat to be saved is a download, from an
address of its own that works for a minute. A file on another computer isn't opened at all, except in
the user's own folders there. A folder opens in the system's window for files. It ends with the program; sessions that work are stopped.

Where other users work on the same computer, start it with `--no-open` and open the address yourself: the one that is handed to the
browser works once, but on Linux and macOS they can see it for a moment, and be faster.

## `arbor` in the terminal

- **`arbor`** is a session in the current folder: text, steps, questions with keys to answer them, and commands that begin with `/`
  (`/help` names them). It writes line by line, so scrolling, selecting and copying stay the terminal's own.
- `/private` looks for private things in the folder's repository ([tools.md](tools.md#before-something-becomes-public)). Enter changes nothing.
- `/jobs` stops what runs beside the session. A timer whose file Arbor didn't write is shown there whole, to be allowed or taken away; Enter
  alone allows nothing.
- **`arbor -p "..."`** is one turn for scripts: the answer on the standard output, everything else on the error output. A pipe is
  added to the message. Nobody is there to ask, so what would ask is refused, but for the commands named with `--allow`; one whose
  guard is held back or fails ([hooks](hooks.md)) is refused all the same. The number it ends with says how it went; `--json` gives
  every step.
- **`arbor sessions`**, **`arbor providers`** list them.
- **`arbor news`** says what is new in each version, the newest at the end.
- **`arbor save <session> [file]`** writes a session's chat as a file, by its ending as HTML (`.html`), as text (`.txt`) or in Markdown.
  Without a name it is Markdown, in this folder under the session's name. It never takes the place of a file that is there.

`arbor --help` has it all. The program is `dist/arbor.mjs` with the page and the folder `files` beside it, and needs Node 22.13 or
later (of Node 23, the 23.4): an older one has no SQLite, and Arbor says so at once. The licenses that lie there go along with every copy.
