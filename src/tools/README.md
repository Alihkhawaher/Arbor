# What the tools go by

- `reading/`: which commands are known to only read, and how a line is read for that. It has a README of its own.
- `words.json`: what other programs are and do, by their names, for the guard's look at any line. Names are in small letters.
- `files/skills/`: the skills that come with Arbor.

## `words.json`

| List | What is in it |
|---|---|
| `SHELLS`, `LANGUAGES` | Programs that read code |
| `RUNNERS` | They start what they are given |
| `LAUNCHERS` | Those, and what sends something to an address or changes what a name means: their own name says nothing of what happens |
| `RESERVED` | Bash's own words, all that `compgen -k` lists, and what cmd has of that kind |
| `DELETERS` | They only delete files and folders, which `delete_file` does as well |
| `EMPTIERS` | They empty the files they are given |
| `FORGETS` | `Remove-` of something of the shell's own |
| `COPIES`, `WRITES`, `GOES` | They copy or move, write, change the folder |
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
