# The whole program, tried end to end

Every part of `src/` has tests of its own. Here all of them run together, as a user has them: the built program, a made-up home and project,
and a made-up model server. Nothing outside `.tools/whole/` is read or written, except that `bypass` puts one made-up file into the recycle
bin and takes it out again.

```sh
source arbor/env.sh
node arbor/whole/whole.mjs                 # every scenario, four side by side, those that take times alone at the end
node arbor/whole/whole.mjs work stop       # only these; --list names them all
node arbor/whole/whole.mjs --bare          # the parts without `src/cli` and without a page
node arbor/whole/vscode.mjs <new.vsix> [--moved]   # on a desktop that nobody sees
node arbor/whole/pictures.mjs <new.vsix>           # the same: takes the pictures of the main README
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
| `code.mjs` | Drives the installed VS Code for these two: windows, commands, the side bar, Arbor's page in a tab. `desktop.ps1` starts it on a desktop that nobody sees, and ends what it left running, such as gits of VS Code's that hang |
| `pictures.mjs` | The main README's pictures, of a made-up hat shop, into `.tools/whole/readme`. It refuses one with a path or a name of this computer in sight; somebody looks at each all the same, and copies it to `docs/pictures` |

After every scenario it is looked at: the server had nothing to refuse, the cache held, no secret is in a request or a file, the page
complained about nothing, no program was left running.
