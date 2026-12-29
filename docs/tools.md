# The tools for a project

The texts that a model reads are in the code, beside each tool. Here is what is not so plain there.

| Tool | |
|---|---|
| `read_file` | Text, in parts when it is long. Word, Excel, PowerPoint and PDF as their text, a picture as itself, a folder as its entries |
| `write_file`, `edit` | A file that is there is written over only after it was read, and not when it has changed since. An edit fits exactly, or, where models are often wrong (spaces, line numbers copied along, quotes), in one single place |
| `delete_file` | By the recycle bin ([asking.md](asking.md)) |
| `grep_search`, `glob` | By the contents and by the names, without what `.gitignore` names (`read_file` still reads that). In threads of their own, so a large project stops nothing |
| `run_shell_command` | One line in a new shell |
| `web_fetch` | A page as text with its links. No sign-in goes along. It has no scripts: the browser is for that ([beside.md](beside.md)) |
| `ask_user_question` | One question with answers to choose from |
| `skill` | A guide for a kind of work |

## Commands

PowerShell 7 on Windows if it is there, else the one that Windows has; Bash elsewhere. A setting changes that. Text goes in and out
as UTF-8, whatever the code page.

One that takes longer than two minutes (a setting) is **left running and never killed**: the model gets what there is so far, ends
its turn, and is woken with the rest when the command ends. For a server the model asks for that from the start. What a session left
running is listed under it and can be stopped there. It ends with Arbor.

Nobody can type into a command. Programs that would open an editor or ask for a password fail at once instead of waiting.

The whole output of a command that is left running, or that writes much, is in `~/.arbor/commands/<session>`, pictures of `web_fetch` are in
`~/.arbor/web/<session>`. Both go when the session is deleted.

**Where it sends something** is written down with each command, as far as the line tells it: a push, a published package, a deploy, a file or a
text to a server (`curl -d`, `ssh host < a`, `mail`, `gh pr create`), a file written to another computer's share. Also what asks nothing, was allowed before or
runs in Bypass. When only the shell knows the place, it says so. What a program sends by itself, such as `npm test` or a script, can't be
seen: that nothing is written there doesn't mean that nothing left the computer. A command whose line leaves something running
(`ssh host cat < a &`) counts as one that still runs, as long as that holds its output open. Which of these ask stands in [asking.md](asking.md).

### Before something becomes public

A push to a repository that is public or that nobody can tell about, a published package, a release, a repository that is made public: before such a
command runs, Arbor looks through what it takes along, and stops when something private is in it, **in Bypass too**. What was public once can't be
called back.

- **Which repositories**: GitHub is asked without a sign-in. One that it doesn't show is private, and not looked through; nor is one on this computer.
- **What is read**: the new lines of the commits that the remote doesn't have yet, their messages, the names of new files, text in other files up to
  16 MB; what the same line commits first; the files that a package or a release takes along; for a repository that becomes public the whole history.
  Not read: pictures, films, packed files.
- **What is private**: the values of your [vault](connect.md#the-vault), however they are written, also in Base64 or put together from pieces; your own words, by the
  setting "Words that stay private"; and what looks like it: keys, passwords, private keys, mail addresses, telephone numbers, IBANs, cards, identity
  numbers, folders with a person's name, servers inside a network, a `.env`, a database, a saved chat. Examples that everybody knows are left out.
  Where the vault can't be opened, the shapes alone count. The comparison is made inside Arbor, and no value is ever shown: only what it is, and where.
- **The question** lists what was found. "Take it out" writes `REMOVED` in its place, in the files and in the commits, which get new ids; the command
  isn't run, and the model hears what changed. "All of it is fine" is kept for good, and never asked again. "Don't send it", or any words of
  yours, stops the command. In `arbor run` nobody can be asked, so nothing is sent.
- **Taking out** leaves a file that has no business there, as a `.env`, in your folder, and git no longer takes it. The old commits stay in this
  repository under `refs/arbor/before-taking-out/`, the files as they were in `~/.arbor/privacy/before/`. The signature of a
  commit or a tag that is written anew is gone. In the middle of a merge or a rebase it refuses. When a whole repository becomes public, the
  remotes get the new commits in place of the old.
- **The look by hand**: *Look for private things* in a project's menu, or `/private` in the terminal, goes through all branches, tags and their history, and
  what isn't committed. There, a value is one row, however often it stands somewhere, and each can be opened, called fine or taken out, here alone or on the remotes, too.
- **What isn't covered**: a push by VS Code's own button or your own terminal, and what a script sends by itself. The look by hand is for these.

A question to an adviser goes through the same look, with the user names of the vault as well.

## Files by the user's own hand

The page "Files" shows and changes the files of this computer. That is the user's own hand: no tool of an agent gets there, and it asks nothing.

- **Places**: the user's folder, its main ones by where Windows has them now, as in OneDrive, and the drives. One that doesn't answer within two
  seconds is left out.
- **A list** has 10,000 entries at most. A link says that it is one; where it leads to another computer, it isn't looked at.
- **Git's marks**: changed, added, not known, left out. A folder is changed when something below it is. A repository may name programs that make its
  files ready (filters): none is started, so a file that such a program changes may count as changed once its time is another one.
- **A search** goes by the name through all below the folder, also through what `.gitignore` names, the nearest first, up to 500. All words have to
  be in the name; `*` and `?` stand for signs. It follows no links.
- **Nothing is written over.** A copy gets a free name, `a (2).txt`; a move or a new name that is taken fails. It may be the same name with other capitals.
- **Nothing is deleted for good.** What the recycle bin can't keep stays. A move to another drive is a copy, and the one before goes into the
  bin; from a drive without one, as many sticks are, only a copy can go.
- **Nothing is left in halves.** A copy stands beside its place as `.12345678.part` until it is whole, and goes when it is stopped, after the
  file it is at.
- **Never changed**: a drive itself, the user's own folder and its main ones, the system's folders, Arbor's data but for the projects in it.

## Checkpoints

Before each message the project's files are kept as a tree of git's, in a store and with an index of the session's own. The user's
index, commits, stashes and hooks are never touched, and nothing appears in the repository.

- What is in the session's folder is kept, not the rest of the repository around it.
- Left out: what `.gitignore` names, single files over 100 MB, a repository inside the repository, and what another program holds
  open; and of files that are new or changed since the last checkpoint, those after the first 20,000 or the first GB. The chat names
  what is left out for its size, its number or as it can't be read, once. A restore leaves all of these as they are.
- A file comes back with the bytes it had, whatever git's settings make of line ends (`core.autocrlf`, `.gitattributes`) and
  whatever filter a file goes through. Only for a large file that git holds as a pointer (Git LFS), and that wasn't changed, the user's own git
  has to find the content.
  The checkpoints of 5.0.1 don't say how each file's lines ended. Where the size that git noted doesn't tell it either, a file comes back
  as git gives it. One whose text is the same stays as it is: when a command changed only its line ends, that isn't taken back.
- Files that Arbor's own tools change get a copy of their own besides. So those can be put back where there is no git, too, or
  outside the project.
- A restore takes back only what the session itself did since that message, in its folder: what it changed is as before, what it made is
  gone. The files at the end of each turn are written down for this too. What it replaces has a copy first, for *Undo*, which goes by
  the same rule.
- **You see it before:** which files go back, by name, and which stay and why: something else changed them, it is unclear who did, or there is no copy,
  as of one that is too large. A file that you saved by hand while a command ran is among those that go back.
- **All of them go back, or none.** When another program has one open, nothing begins, and it is named. When one can't be written in the middle of it, all
  are put back as they were, also after Arbor ended just then. The same holds for *Undo*.
- *Undo* works after new messages, too: what they did to the files goes with them, by the same rule, and is named before. It can be taken back in turn.
- **The folder that Arbor makes for a new session** gets a git repository of its own, so that a restore can bring back what commands changed there. It goes with
  the session when nothing else is in the folder and you did nothing with that repository. Without git, or with the checkpoints switched off, there is none.
- When no checkpoint can be made, the chat says why. Then a restore brings back only what Arbor's own tools changed, and never takes
  an older state for that message's.
- **Without git, in Bypass,** what a command would write over or delete in the project is copied into the session's own store first, and what became of
  it is in the history, with the way back. Of a script that may write anywhere the whole project is copied, but for what is made again (`node_modules`,
  `.venv`, `__pycache__`), when it has no more than 2,000 files and 50 MB. What a command deletes outside of the project, or though git ignores it, is copied
  with git, too, and asks only where that can't be ([asking.md](asking.md#bypass-asks-before-something-is-gone-for-good)).

One file alone can be brought back, too, as it was before a message or before a restore. Arbor first says what that means, and how the file
was changed. It goes by the same rule: when something else changed the file since, or there can't be a copy of how it is now, it stays, and
Arbor says why. That can be taken back again, and *Undo* of the last whole restore still works. A folder that was deleted, or a file too large for
a copy, comes back out of the recycle bin, unless something else is in its place; not on macOS, whose bin doesn't say where a thing was.
Nothing is brought back while the session works.

What a turn's commands changed is known when the turn has ended, there was a checkpoint, and no other session was at work in the folder. Else Arbor
doesn't guess. A file that both a tool and a command changed is named without its number of lines.

Several sessions and the user may work in one folder. So a file stays as it is, and the chat names it, when

- something else changed it before or after the session did, or
- it is unclear who changed it: a command did while another session was at work in the folder. What Arbor's own tools write is always
  known. Sessions that this one started count as this one.

One thing can't be told apart: what the user changes by hand while a turn with commands runs counts as the session's. A restore takes
that back too, and *Undo* brings it again. A hook ([hooks.md](hooks.md)) is a command here: a turn in which one ran is such a turn, as nobody
knows what it changed.

## Skills

A folder with a `SKILL.md`: a name and a line about when to use it at the top, then the guide. The model sees the names and lines,
and reads one when it fits. They are looked for in `~/.arbor/skills` first, then in the
project's `.arbor/skills`, `.agents/skills` and `.claude/skills`, then among those that come with Arbor. So a project can't put its own in
the place of one that the user has; where one of the same name is passed over, the list says that this is the user's.
A new session that has no folder yet has no project's.

In Bypass a session may change those in `~/.arbor/skills` without a question ([asking.md](asking.md)). Before a command that names them, all of
that folder is copied; afterwards only what changed is written down, and the command's result names it. So *Rewind* at the message puts it back,
with all else that the session did since then, and *Undo* brings it again.

- **The user is told** of each call that changed one, in Bypass too: the tools say which files of which skill, how many lines, and whether there is
  a copy. A command that is left running says it again at its end.
- The copies belong to the session. When it is deleted, what it did to the skills can't be taken back any more.
- What another session's tools write meanwhile counts as that session's. Where commands of two sessions had to do with the skills at the same time, or
  a file was changed in between, nobody knows whose it is: a restore leaves it and names it. What the user, or another Arbor beside this one,
  changes there while such a command runs counts as the session's.
- When Arbor is ended in the middle of a command, what that command did to the skills isn't written down.

Three come with Arbor, and a chat hears only of those that are of use to it:

- `arbor-media`: how to make pictures, speech and videos well with the media tools ([connect.md](connect.md)).
- `windows-sandbox`: how to try something in Windows Sandbox, a Windows that forgets all when it closes. On Windows alone.
- `devbox-vms`: how to work with devbox VM Manager, a program that runs Docker images and Linux in small virtual machines. Only while an
  MCP server named `devbox-vms`, its own, is on in the settings: Arbor neither has that program nor gets it.
