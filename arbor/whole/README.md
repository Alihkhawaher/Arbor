# The whole program, tried end to end

Every part of `src/` has tests of its own. Here all of them run together, as a user has them: the built program, a made-up home and project,
and a made-up model server. Nothing outside `.tools/whole/` is read or written, except that `bypass` puts one made-up file into the recycle
bin and takes it out again.

Arbor starts programs that it finds on the computer: its Windows app, by `LOCALAPPDATA`, and Claude Code and Codex, by the `PATH`, `USERPROFILE`, `APPDATA` and
`LOCALAPPDATA`. No try-out may find those of whoever works at the computer, with their real vault and their real accounts: every script gives made-up folders, and
`world.mjs` starts nothing, neither Arbor nor VS Code, when one of them isn't in `.tools/whole/`. It also takes a folder with a Claude Code or a Codex out of the
`PATH`.

```sh
source arbor/env.sh
node arbor/whole/whole.mjs                 # every scenario, four side by side, those that take times alone at the end
node arbor/whole/whole.mjs work stop       # only these; --list names them all
node arbor/whole/whole.mjs --bare          # the parts without `src/cli` and without a page
node arbor/whole/vscode.mjs <new.vsix> [--moved]   # on a desktop that nobody sees
node arbor/whole/short.mjs <before.vsix> <new.vsix> # what a small release needs, about four minutes
node arbor/whole/browser.mjs <new.vsix> [starts]   # for every release: Arbor's browser started afresh 60 times, and no page may stay black
node arbor/whole/welcome.mjs <new.vsix> [tries]    # for every release: the walkthrough comes once to a new user, and over no page that is open
node arbor/whole/new.mjs <before.vsix> <new.vsix> [steps]  # what 5.0.6 to 5.0.8 brought: MCP servers that wait, replies, a page that hangs, many files, copying, tabs
node arbor/whole/ten.mjs <before.vsix> <new.vsix> [steps]  # what 5.0.10 brought: the vault's kinds, Files, History, spelling, Claude by subscription
node arbor/whole/eleven.mjs <new.vsix> [steps]     # what 5.0.11 brought: Slide, and own skills and rules in Bypass
node arbor/whole/thirteen.mjs <before.vsix> <new.vsix> [steps]  # what 5.0.13 brought, as an update with keys; `--first <new.vsix>`: for a new user, up to a real search
node arbor/whole/fifteen.mjs <before.vsix> <new.vsix> [--slow]  # what 5.0.15 mended: Bypass and Secure over an update, and what was called fine before a push
node arbor/whole/sixteen.mjs <new.vsix>            # what 5.0.16 brought, on a computer without Arbor's Windows app
node arbor/whole/seventeen.mjs <new.vsix>          # what 5.0.17 and 5.0.18 brought: the Claude Code and the Codex of their makers' apps, and who is signed in there
node arbor/whole/seventeen.mjs <new.vsix> <5.0.18.vsix>   # and 5.0.19: sign-ins of Arbor's own beside this computer's
node arbor/whole/cards.mjs <new.vsix>              # what 5.0.20 brought: the cards on the page of a new session
node arbor/whole/both.mjs sync|browser --vsix <new.vsix>  # Arbor beside its Windows app, here a made-up one; with the real one in a VM, where a second script drives that
node arbor/whole/sandbox.mjs --vsix <new.vsix>     # a new user's first minutes, at most five (seven in Windows' sandbox or a VM); `--pack <folder>` lays together what Windows' sandbox or a VM needs for it and for `both.mjs`
node --test arbor/whole/world.test.mjs             # in whose home `sandbox.mjs` may work, that none of the user's programs is found, and what is taken out of the recycle bin
node arbor/whole/twelve.mjs <before.vsix> <new.vsix> [steps]  # what 5.0.12 brought: the vault asks each time, a card on a payment page, ChatGPT by subscription
node arbor/whole/side.mjs <new.vsix> [steps]       # the side bar as it is used all day, with a thousand sessions, a limit, a file's menu
node arbor/whole/pictures.mjs <new.vsix>           # the same: takes the pictures of the main README (`--size 1582x991 --larger 1.4 --light` for another shape and look)
```

With `--hold <file>` nothing new is begun while that file exists; a scenario that has begun goes on to its end.

A scenario that needs a part that isn't there yet is left out and says so. Pictures and `results.json` are in `.tools/whole/`, and so is what
each scenario left behind, in `run/<name>` (home and project), until it runs again. The exit code is 1 when anything failed.

| | |
|---|---|
| `server.mjs` | The model server: OpenAI's chat completions with llama.cpp's numbers, Anthropic's messages, media, a small web page. It refuses what real servers refuse, and notices a request that doesn't begin with the whole of the one before. Also a program by itself |
| `world.mjs` | A scenario's home, project, server and program, and its connection to it |
| `hand.mjs` | The user: over the contract (`Hand`), or by clicks and keys on the page (`PageHand`). `WORDS` is what stands on the page |
| `page.mjs` | The installed Edge or Chrome without a window, by its debugging port |
| `calls.mjs` | Calls as a model writes them: the tools' names and arguments, only here |
| `scenarios/` | What is tried: `chat` in and between sessions, `around` them, what is `hard`, `hooks`, the way `back` while others work in the same folder or git turns the line ends, `schedules`, which wait for real minutes and so take up to four each, and an old Arbor's data `moved` over, from its own folder and from Cline's |
| `vscode.mjs` | What VS Code adds: tabs, the tree, a restart, what waited at the end, a broken file named over the sessions, two windows, and with `--moved` a made-up old Arbor's data, or with `--old <old.vsix>` what a real one leaves; `--over <old.vsix>` is installed before, `--between <5.0.1.vsix>` moves the old data first, and `--reloads 10` loads the window again so often. Its windows have a profile, extensions and a home of their own, which is looked at before Arbor is started |
| `ten.mjs` | 5.0.10 over the release before, with keys in its vault, and back again; a sign-in, a card and a note; the browser signs in by itself and offers to keep what was typed; Files with its keys; Secure refuses what leads out; a `grep` in a loop; History; spelling in English and Arabic (never "Add to the dictionary"); Claude by subscription with the made-up program. It looks for each secret in every file and every message to the model |
| `eleven.mjs` | *Slide*: the older part goes without a request for a summary, and the choice stays with its session. In Bypass a shared skill and the user's rules are changed without a question and told, in Auto they ask, and the history brings them back |
| `thirteen.mjs` | An update from the version before, with keys and a row for Exa: one real search, *Bypass* through a day's commands (a copy, a dropped table, Reload Window), rewind and its Undo, a picture drawn on, *Send now*, the list after a slash, thinking levels, the second grip, what the agent shows, the user's click in the browser, its sound and shield, the bell and *What's new*, what is private before a push, sub sessions, an adviser, a first change through a connector, Enter at once after a command, the tip of a session. With `--first` a new user: the first page as it is, a message, the same search, a folder of its own, the lesson, the website task. The searches and one look at example.com are all that leaves this computer |
| `fifteen.mjs` | An update with a session in *Bypass*, one in *Secure* and a key in the vault, looked at after two restarts; and in a new Arbor a push that names something private, called fine once and never asked about again |
| `sandbox.mjs` | An Arbor that was just installed, for Windows' sandbox, where nothing but `--out` is written to: a line for each check in `result.txt` with pictures beside it, and an end after five minutes at the latest, in the sandbox or a VM after seven, as a new Windows is slow. It tells how many seconds the models took after the key: over 10 is WRONG, and the rest is tried all the same. Over 5, or when none come, it also says where the time went (`times.mjs`): the vault's files, the server, the programs of VS Code's extension host, the logs. It also starts in a Windows VM that is thrown away, with `--throwaway-vm` and an empty file `C:\arbor-test-vm.txt` that somebody put there, never with one of them alone. With `--vsix` the same on a computer in use, with a made-up home and out of sight, first without Git and then with it. After a restart a session in Bypass may never show another choice or ask, however late the vault opens: the line tells what was chosen, and since when. `--slow` beside `--vsix` makes the vault late: PowerShell then needs about 8 seconds to start, for this VS Code only |
| `sixteen.mjs` | Without the Windows app: the vault has no *Sync* but says why, the browser holds back what is on its short list and what an own rule names, a site is let in and out again, Technlov is at the foot of *What's new*. The forms of Anthropic and OpenAI have a button for a subscription, which says that Claude Code or Codex isn't there, and *Use a key instead* leaves nothing in the list |
| `seventeen.mjs` | Made-up programs, laid into the folders of the Claude app and the Codex app: with none the forms say what to install; then they say whose program it is, a press gives its models, and a message gets its answer. The newest counts, whatever its folder is called, also after an update of the app while VS Code is open. Who is signed in stands in the forms and in the list; with another account the chat's next message goes to a new program, with nobody signed in all is as without one, and the addresses are in no file of Arbor's and in nothing that a model got. With 5.0.18 as the older one: a provider made there goes on with this computer's account, another account comes beside it and is used by its own chats alone, a cancelled sign-in leaves no folder and no program, a provider changes its account in the middle of a chat and back, who signs in while a chat is in front of the settings has the provider all the same, and only one when the sign-in was begun twice, a sign-in is there after a restart and goes with its provider, and this computer's own is never touched. Codex's page for a sign-in is caught at VS Code's question, where only Cancel is pressed, and a made-up browser stands behind that |
| `cards.mjs` | The cards on the page of a new session: none without a model, each with its drawing, in a wide and in a narrow tab, where the message box stays in sight. Words of a card, real typing behind them, another card, and one session with that text. The lesson, whose card goes once there is a session of the user's own. The arrows, and two points of the system prompt. The cards that open a window of Windows are never pressed |
| `both.mjs` | Arbor in VS Code beside its Windows app. `sync`: six syncs of made-up entries, with a yes for *Updated*, then for *Deleted*, one with nothing to offer, a no and a *Cancel*; each time both sides are looked at. `browser`: the app's ad lists count here, also where they give a page an empty answer in an ad's place, a site let in and an own rule go both ways. It drives this side only. The app's script and this one write small JSON files into one folder (`--meet`), `vscode-<step>.json` and `app-<step>.json`, and wait for each other's, a minute each time; a side that can't go on writes `…-over.json`. It starts under the same conditions as `sandbox.mjs`, and ends after seven minutes at the latest. With `--patient` it types only once the message box has kept the keyboard for a second: only to try the rest when something takes it |
| `app.mjs` | The made-up Windows app for `both.mjs --vsix`, with somebody who says yes and no. The registry isn't asked for its version |
| `fresh.mjs` | What `sandbox.mjs` and `both.mjs` share: in whose home they may work, the report, steps that can't hang |
| `times.mjs` | Where the time went between a server's key and its models |
| `steps.mjs` | The steps that `thirteen.mjs` and all that came later share |
| `twelve.mjs` | *Ask me each time* for a sign-in and for a key that a connector reads, in Bypass: Enter is no yes, a yes counts once. A made-up card on a made-up payment page: nothing is sent, and its number is in no chat, history, picture or file. ChatGPT without Codex, Claude with the made-up program |
| `short.mjs` | The short round in VS Code: over the release before a chat that goes on, a restore, *Try again*, the browser, two commands that must ask, the message box letter by letter, the switch *Thinking* |
| `browser.mjs` | Arbor's browser from its start to the first picture, again and again, about five minutes. A page that stays black comes in bunches, so beside a clean run one of a version that had it (5.0.13 before its release) tells whether it could have come at all |
| `welcome.mjs` | A new user who chooses *New Session* before Arbor has started, three times, and one who opens nothing, each with a restart. When the walkthrough is there before the command is chosen it says "again" and repeats the try, three times at most |
| `code.mjs` | Drives the installed VS Code for these: windows, commands, the side bar, Arbor's page in a tab. `desktop.ps1` starts it on a desktop that nobody sees, and ends what it left running, such as gits of VS Code's that hang |
| `pictures.mjs` | The main README's pictures, of a made-up hat shop, into `.tools/whole/readme`. It refuses one with a path or a name of this computer in sight; somebody looks at each all the same, and copies it to `docs/pictures` |

After every scenario it is looked at: the server had nothing to refuse, the cache held, no secret is in a request or a file, the page
complained about nothing, no program was left running.
