# Known to only read

Which commands run without a question, and in plan mode at all. The question is never "does this do harm", as that list never ends, but "is this one of the plain commands we know". Everything else isn't known: in plan mode it doesn't run, in Auto it asks, in both it may be harmless.

- `commands.json`: the programs, their options and what else may follow them.
- `lines.json`: whole lines and the answer to each. `tools/reading.test.ts` runs every line of their shells. The lists in `program` are
  programs that are started with their words, without a shell; nothing here starts one so, and no test uses them.
- This file: how a line is read. The reader is `tools/reading.ts`. **The three are shared with another program: a change to one is made in both
  or in neither.**

## The answer

Of a line, one of:

| | Plan mode | Auto |
|---|---|---|
| `reads`: changes nothing, runs none of the project's code, reaches no other computer | runs | runs, when every path in it is in the project; else asks |
| `reaches`: the same, but asks another computer | runs as in Auto | asks |
| `runs`: builds and tests, which run the project's code | runs as in Auto | asks, once per program and verb |
| not known, with what it was that isn't | is refused, with the reason and what passes | asks |

The answer of a line is `reads` when all of its commands do; else `runs` when one does; else `reaches`. `curl` reads when every address it is given is on this computer (`localhost`, `*.localhost`, `127.` with only digits and dots after it) and it follows no server to another (`-L`, `--location`).

## The form of a line

A line is commands joined by `|`, `;`, `&&`, `||` or a line end. Nothing may stand between two of these but a command, a line end or a comment; a `;` may be the last sign. A comment is `#` at the start of a word, up to the line end. `&`, `<`, `(`, `)`, `!`, a backtick and `$` stand nowhere outside quotes, but where this file says so.

**Signs.** Control characters but tab and line end aren't read, nor is a line end (`\r`) without its `\n`. Beyond ASCII only letters, marks and digits (`\p{L}\p{M}\p{N}`), without U+02B0 to U+036F and U+FF00 to U+FFEF: PowerShell takes some of the others for quotes and dashes, and Windows turns some into them on the way to a program.

**A bare word** is of letters, digits and `_ - . / : = + ^ % ~ @ # * ? [ ]`; in PowerShell also `\`, in the others also `,`. It doesn't begin with `@`. For a POSIX shell it begins with `*`, `?` or `[` only where the entry has `stars`, as a file's name may begin with `-` (`./*.rs` passes everywhere). There a bare word with one of the three in it stands for any number of files: it passes only where the entry takes any number of words, never as an option's value (`uniq src/*` would write the second file). As names of files come in its place, it counts as a `path`, whatever kind of word it is, after `echo`, too (`echo ~/.ssh/*`), but not one with `://` in it. In Auto nothing passes where a file that such a word stands for begins with `-`.

**A quoted word** is `'…'` or `"…"`, whole: it begins and ends the word, and isn't empty. The other places for a quote are right after `--name=` or `--name=word:` (`--format="%h %s"`, `--pretty=format:'%h'`) and after `/x:` with one letter (`/c:"two words"`), up to the word's end; there it may be empty. In it:

- no line end;
- no `\` as its last sign when there is a space or a tab in it, too, and in a POSIX shell none in `"…"`: a program takes the quote after it for a sign;
- in `"…"` no `$` and no backtick, and in a POSIX shell no `\\`;
- a `"` in `'…'` only in a POSIX shell, or for a cmdlet: PowerShell hands it on to a program without what it means.

**Nothing written.** `2>&1`; in PowerShell `>$null`, `2>$null`, `*>$null`; in a POSIX shell `>/dev/null`, `2>/dev/null`, `&>/dev/null`. Each after a space, with spaces or none before its target. No other redirection.

**A comma** outside quotes makes a list in PowerShell. It passes between two words of a cmdlet, spaces around it or not; each of them is looked at by itself, as what the first one is. A program gets the list in one piece, so there it is one word with commas in it (`-L 10,20`): only without spaces and quotes, and not in a word that begins with a single `-`, where PowerShell knows no list. No block stands after a comma.

**A block** (`{ … }`) passes in PowerShell only, for the cmdlets that have `block`, and only when it matches that pattern of `blocks` as a whole, whatever its case. Its signs are those above.

**What goes through `|`** in PowerShell. A cmdlet that takes a `path` takes one from there, too: `"C:\other\a.txt" | Get-Item | Get-Content` reads that file, `Import-Csv a.csv | Get-Content` the ones in the column `Path`. So a cmdlet with a `path` among its `words` or `values` that is given none and stands after `|` is known only when it gets files (`pipe`); one with `search` also when it gets text. A program hands on text, and so does a text in quotes that stands alone. `files` with `-Name` hands on text, too: a bare name may lead elsewhere, as PowerShell reads a folder `~` of the project as the user's own and `K:` as a drive. So nothing is known of what takes the names that `git ls-files` gives. `same` hands on what it got, but with `-ExpandProperty` it is as `part`: of files and of text that hands on text, as the part of a file may be the folder it is in; of anything else, anything. The parts `FullName`, `Path` and `PSPath` of files are these files again (`% FullName`, `% { $_.FullName }`), and so is `$_` alone. What `search` finds in files that it got or was given names them, so it hands on files; without them, and with `-Raw`, text. A cmdlet with `cut` opens nothing: it takes whatever comes.

**`(Get-Content a).Count`**, in PowerShell and as the whole line, on one line: what is in the brackets is read as a line of its own. Instead of `Count` also `Length`, `Sum`, `Average`, `Maximum`, `Minimum`, `Lines`, `Words`, `Name`, `FullName`, `LastWriteTime`, `CreationTime`, `Source`, `Path`, `Version`, `Status`; ` / 1KB`, `1MB` or `1GB` may stand after it.

**What `echo` shows.** After `echo` or `printf` in a POSIX shell, up to the next `;`, `|`, `&`, `<`, `>`, `'`, backtick, `\` or line end, outside of quotes that are open there, and with no `*`, `?` or `[` left beside them, these are read as a plain word: `$?`, `$PATH`, `$HOME`, `$PWD`, `$SHELL`, `$USER`, `$OSTYPE`, `$LANG`, the same in `${ }`, and `${PIPESTATUS[0]}`. In PowerShell, after `echo`, `Write-Output` or `Write-Host` and up to a bracket, too: `$?`, `$LASTEXITCODE`, `$PWD`, `$HOME`, `$env:PATH`, `$env:USERNAME`, `$env:COMPUTERNAME`, `$env:OS`, `$env:PROCESSOR_ARCHITECTURE`. No other variable: it may hold a secret. There each of them is also a command by itself, and so are `$PWD.Path`, `$PSVersionTable`, `$PSVersionTable.PSVersion` and `$env:PATH -split ';'`; and a text in quotes that stands alone is shown (`"---"; git status`). Only the variable is replaced before the line is read, never a quote alone: else what stands behind it would be read as something else.

**`cd`** (`chdir`, `set-location`, `sl`) has one word, a folder that is there, which counts as a `path`, too: outside the project the line asks as for any other path there. What isn't `reads` doesn't pass in such a folder, nor does `git`, also with `-C`, or a word of `alone`: they go by the settings of the folder they are in, which may name programs. A folder in the project that is a link to one outside counts as outside here. It is the first command of a line or stands after `;` or a line end, and isn't piped: `&&` may stand after it, `||` not. From there on paths are of that folder.

A program that is started with its words, without a shell, has no form: each word is what it is, of the signs above without tab and line end. The rules below count; of the entries only those without `shell`.

## The program

The first word, bare, never in quotes, without a path. Case doesn't count, nor does `.exe` at its end; a `batch` one may end in `.cmd`. In PowerShell the entries with `"shell": "powershell"` come before the others; with `.exe` no cmdlet is meant. Entries with `"shell": "posix"` are for the others only.

## An entry

| Key | What it says |
|---|---|
| `name`, `also` | The program and its other names |
| `shell` | Only there: `powershell` or `posix` |
| `is` | `cmdlet`: options in any case, lists, blocks. `exe`: always an `.exe` or `.com` on Windows, or a part of the shell. `batch`: a `.cmd` there. Each program that is neither `cmdlet` nor `exe` may be one, and then cmd reads its words again: they are only of letters, digits, spaces and `_ - . / \ : = + ~ @ , * ? [ ]`, besides what isn't ASCII, in every shell |
| `does` | `reads` when it isn't there |
| `flags` | Options with nothing after them |
| `attached` | Options with nothing after them, or a text after `=` |
| `values` | Options with a value, by its kind: the next word, or after `=` |
| `optional` | The same, where the value may be left out: the next word is it when there is one that isn't an option |
| `alone` | Options that pass only as the one word there is, letter by letter; then it `reads`, whatever `does` says. Only where no file of the project can say which program that is, or have it run something: `cargo --version` starts what `rust-toolchain.toml` names, so there it is a subcommand or a flag |
| `pairs` | Options with two values, both of this kind: `--arg a b` |
| `joined` | One-letter options without a value may stand together: `-rn` |
| `stars` | A word may begin with `*`, `?` or `[` in a POSIX shell: a file with the name of an option does no harm there |
| `numbers` | `-20` is an option |
| `slash` | Options begin with `/` too, in any case, and each word that does is one. Git Bash makes a path of such a word, so there it isn't known. A value stands after `:` (`/c:x`) or is the next word |
| `words` | What the other words may be, kind by kind; `…` at the end of one: any number of them. Not there: none |
| `instead` | With one of these options the first kind of `words` isn't there |
| `named` | Other words only together with one of these options |
| `needs` | One of these options has to be there; what stands after `--` counts, where that has an entry. With `starts` it has to stand before that program |
| `after` | An entry for what stands after `--`. Not there: `--` passes, and changes nothing |
| `block` | The kind of block it takes |
| `pipe` | Of a cmdlet, what it hands on through `|`: `files` it was told to look at; `text`; `search`: it takes text for what to look in, too, and hands on what it finds; `cut`: text that it cuts out of names; `same`: what it got; `part`: a part of what it got, or a text about it. Not there: anything |
| `starts` | Of a program or a subcommand. The next word is one of these programs, in any case but without an ending, and it and the rest are read by that one's entry. What it does is said here, not there |
| `commands` | Subcommands, by all their words (`stash list`), `|` between two names. The longest that fits is taken. Before one only the options of the program itself. A program with `commands` and none of them passes only by `alone` or `starts` |
| `with` | Shared options, from `groups`; what is there and here is put together |

A subcommand has `is` from its program, and `does` where it doesn't say otherwise; nothing else.

**Every word that begins with `-` has to be an option of that entry, wherever it stands**, by its whole name, for a program in quotes or not. To a cmdlet a word in quotes is never an option, but a value or another word (`Select-String '-EA' a.txt`). So it doesn't matter whether we are right about which option has a value: nothing hides behind one. The two exceptions are `-7` as the value of an option that takes a `number`, and a `-` alone, which is a plain word. A one-letter option whose value is a `number`, a `key` or a `file-type` may have it attached: `-A3`, `-k2`, `-trust`. A `text` after `=` may be empty. In PowerShell no parameter is known by the start of its name or with a colon.

## Kinds of words

Those in `kinds` match that pattern as a whole, for a cmdlet in any case. `<name>` in a pattern stands for the one of that name in `parts`. The patterns use only what the regular expressions of most languages have in common, and no `\w`, `\d` or `\s`, which mean more to the one than to the other. The others:

- `text`: any.
- Those in `not`: any text in which that pattern is nowhere. A `filter` is one for jq that names neither the environment, which it would show, nor a file.
- `path`: a file or a folder. Not with two slashes at its start (another computer), nor with a `:` but in a drive with its slash (`C:\`): PowerShell has other things under such names. `..` only at its start, as what is before it may be a link.
- `object`: what git takes: a commit, a branch or a path. As `path`, but `:` passes.
- `inside`: a `path` in the project. What comes after `::` is the name of a test.

A path is in the project when it is that folder or in it, from the folder where the command runs; `~`, only alone or before a slash, is the user's folder, and never in it. In Auto each `path` and `object` has to be, or be allowed as for reading a file: links are followed there, and Arbor's own files are never read without a question. A word that is no path (`HEAD~1`) is in the project by the same rule.

## What this doesn't look at

- What the user has set up: an alias of git, a hook of its file watcher, a configuration that names programs, another program of the same name earlier in `PATH`.
- A folder in the project that is a git repository of its own, with such a setting in it. One without a work tree, which can lie among the project's files unseen, brings none: commands that are known run with `safe.bareRepository=explicit` and `core.fsmonitor=false`, in `GIT_CONFIG_COUNT` and its kin.
- What a build or a test does: it is the project's code. So they are only known by plain names and with paths in the project.
