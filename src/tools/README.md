# What the tools go by

- `reading/`: which commands are known to only read, and how a line is read for that. It has a README of its own.
- `words.json`: what other programs are and do, by their names, for the guard's look at any line. Names are in small letters.
- `files/skills/`: the skills that come with Arbor.

## Whose change it is

A restore, its undo and the list of changed files go by one rule (`history.ts`): only what the session itself did counts.

- What Arbor's own tools write is in the session's own list, with a copy from before and the print of what they made of it.
- What else a turn changed, by a command or a server's tool, is the difference between the files at its beginning and at its end. It is
  the session's only when no other session was at work in the folder meanwhile, in any window. Its sub sessions work for it and are no others.
- A file goes back when each change since then follows on the one before and the last one is what stands there now. Else somebody else
  changed it: it stays, and the chat names it. So does a file when it is unclear who changed it.
- What the user changes by hand during a turn with commands can't be told from what the commands do.
- A restore is written down as a turn of its own before it begins, with copies of all it replaces: an undo is a restore to before it, and a turn as
  well. `State.undo` is the place of the last one. When one fails, or its program ended, `mend` goes to before it, and to the `undo` of then.
- `bringBack` is a restore of one file, and a turn of its own as well. Its mark is that turn's place in the list, or `bin` for what came out
  of the recycle bin. It never moves the place that *Undo* goes back to.
- The tools that write and delete tell each change themselves (`did`); `changedIn` gives the rest of the turn.

## `words.json`

| List | What is in it |
|---|---|
| `SHELLS`, `LANGUAGES` | Programs that read code |
| `RUNNERS` | They start what they are given |
| `LAUNCHERS` | Those, and what sends something to an address or changes what a name means: their own name says nothing of what happens |
| `RESERVED` | Bash's own words, all that `compgen -k` lists, and what cmd has of that kind |
| `DELETERS` | They only delete files and folders, which `delete_file` does as well |
| `BINNERS` | They put files into the recycle bin |
| `EMPTIERS` | They empty the files they are given |
| `FORGETS` | `Remove-` of something of the shell's own |
| `LETS_GO` | `Remove-` of a connection or a mark, which takes nothing away |
| `COPIES`, `WRITES`, `GOES` | They copy or move, write, change the folder |
| `FILES` | They take files, as those that delete, copy, write and search do: for these `//a/b` in quotes is another computer, too |
| `BY_PIPE` | PowerShell's cmdlets that take the files from `\|`, too, when the line names none |
| `PATTERNS`, `SAYS` | A pattern in their first word, text they only show: no other computer either, however it is written |
| `LABELS` | Build tools that name their own things `//src/app:all` |
| `GIT_PLACES`, `GITS` | Git's commands that take a repository or a folder; and the usual ones, which are no alias |
| `FETCHES` | Between `$(` and `)` for a shell to run, what they give is code from elsewhere, not a program that sets itself up |
| `MAKES` | What they give is made as they run, or is in the line already: sent out, it gives no file away |
| `LOSING` | Words that lose or publish something, for a line that couldn't be read to its end. The deleters and emptiers belong to it |
| `DATABASES`, `EMPTIES` | Whatever text reaches the first, they do; the second empty a database by their name |
| `VALUED` | Options with a value that may stand before a subcommand |
| `VERCEL_LOOKS` | What `vercel` does without a deploy |
| `TO` | Of a deploy's words, those that say to where |
| `PLAIN` | Programs without verbs: what they do is in their name, whatever follows it |
| `BUILDERS` | What they do is one or more targets |
| `RUNS` | Options of any program that name one to run, or a file that does. Many programs take the start of an option's name for it |
| `FOLDERS` | Options of any program with the folder it works in, or a file that says so |
| `HARMLESS` | Options before a verb that change nothing of what it does |
| `MODULES` | `python -m` of these runs what it is given |

The tables beside the lists: `STARTERS` (what may stand before a program: its options with a value, and how many words it wants for itself),
`RUNS_OF` (as `RUNS`, for one program alone), `VERBS` (by program: verbs that have no lasting yes, and those that say nothing without the word
after them).
`LEADS` (what starts a package's program, as `npx`, with the words that come before that one, as `exec`; none when it follows at once),
`OTHER_NAMES` (packages whose program has another name).
