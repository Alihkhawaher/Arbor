# Asking

Arbor asks where a yes means something, and nowhere else: "Too many questions, and the user will disable all security" (the owner).
It guards against mistakes of a model. It is no wall against a program that means harm, which could do so in many other ways.

## Mode and asking

| | |
|---|---|
| **Plan** | The model looks and makes a plan. What isn't known to only read is refused, with the reason, and nobody is asked. *Carry out* changes to Act |
| **Act, Auto** | Reads what is in the folder and asks before the rest. "Don't ask again" makes the questions fewer |
| **Act, Bypass** | Asks only before something is gone for good or costs money, and where you want it yourself: an entry of the vault on "Ask me each time", a hook of yours |
| **Act, Secure** | Asks as Auto does, and refuses what leads out of the project: see "Secure" |

**Only the user switches between Auto, Bypass and Secure**, in the page or in the terminal. No tool, setting, file, variable or link can. A
new session is in Auto. Bypass and Secure stay when Arbor is started again. A sub session begins as its parent is; Bypass that it has only from
there, or from a schedule, ends with Arbor.

**A switch counts at once:** what waits for a yes is judged again, and in Bypass goes on, unless it asks there, too.

**Kept Bypass is sealed** by the vault, for one session each: a copy of it is worth nothing for another session, and once you went back to Auto or
Secure, or deleted the session, nobody can bring it back by an older copy of the file. If the seal
is broken, the session is in Auto, without a word. `arbor -p` neither keeps nor ends it.

**After a start it takes a moment until the vault is open**, on a slow computer some seconds. Until then the page shows *Bypass* with a dashed edge, and
the terminal says "Bypass, still being read". What would ask in Auto waits for that, also hooks and new sub sessions, and nobody is asked; everything
else runs. What you choose meanwhile counts at once. If the vault can't be opened, Arbor asks as in Auto, and the chat says so once, with the reason.
Arbor looks again with your next message, and when the vault opens for something else. A choice of Bypass that the vault couldn't keep is kept then, too.

**A schedule's session** ([beside.md](beside.md), "Schedules") begins in Auto, always. Its message is the user's own words, so their lasting
yeses count in it. Nobody may be there: what it asks waits for the user.

## Secure

For work that is to stay by itself: only the project folder; no vault, no connectors, no local network. The basis is Auto: what changes a file or
runs a command asks. What leads out is **refused**, with the reason for the model, and nobody is asked. No yes from before opens it.

- **The vault, connectors, MCP servers, the memory and schedules**: none of them, but for the web search that Arbor comes with. The memory has other projects in it, and a schedule would begin
  sessions that aren't in Secure.
- **Signing in from the vault** (`fill` in the browser): refused before the vault is looked at, so the model doesn't learn which entries there are. What the
  user types into a private page isn't offered for the vault either.
- **Paths outside of the session's folder**, read or changed, by a file tool, a command or a timer. Files that the user gave with a message can be
  read, and so can the skills and the session's own results.
- **The user's own rules and the shared skills** aren't changed from here.
- **This computer's servers and its network**, always: `localhost`, `192.168.1.1`, a name that leads there.
- **A command that names an address**, whatever the switches say: `curl https://...`, `git clone https://...`, `git push`, `npm publish`,
  `npm run dev -- --host 0.0.0.0`. An address in a text that is only shown, looked for or given to git (`git commit -m`) is none.
- **A command whose reach can't be told asks**, each time where it has no plain name: `curl $URL`, `python -c "..."`. The user's yes to any command
  of a session doesn't count here; one for a named command does. `npm install` and `git fetch` name no address, so they ask, and go to the
  internet after a yes.
- **A timer's command**, as it would run while nobody looks, and another Arbor (`arbor -p`).
- **Other sessions**: seen are the one that started this one, and those that work in its folder. A message goes only to one in Secure, or to the one
  that started this one. Sub sessions are in Secure, too, and work in the same folder or one in it.

**Two switches** stand beside it. Both are on at first, are kept with the session, and only the user changes them.

- ***Web search***: the search of Exa and of Firecrawl, which Arbor comes with, known by their address and the tool's name. The words it searches for leave
  this PC. No other tool of theirs and no other server is let through, and none when *Web search* is off in the settings.
- ***Browser***: pages of the internet, with `web_fetch` and in the browser, there in a private context, marked "Incognito": `beside.md`.

With both off nothing goes to the web. In the terminal: `/secure`, `/secure search off`, `/secure browser off`, `/auto`; `arbor --secure` begins one.

It is no wall. The model itself may be on the internet or in the local network, and the media tools use the servers on the internet that
the user set up: that is Arbor's own way, not the agent's. A media server in the user's own network is left out, unless the session's model is on it. A program of the project that the user lets run (`npm test`) can reach whatever the user can. Bringing a file back on the page *History* is the user's own hand, and works as in any other session.

## What asks

| | Auto | Bypass |
|---|---|---|
| Reading in the session's folder, or files the user gave | runs | runs |
| Reading elsewhere | asks; *again*: that folder | runs |
| Changing or deleting a file in the folder | asks; *again*: all of these, until the session ends | runs |
| Changing one elsewhere | asks; *again*: that folder | runs |
| A command known to only read | runs, when all its paths are in the folder | runs |
| Any other command | asks; *again*: its program and verb (`npm test`), in this project | runs |
| One without such a name: a loop, `xargs`, `$( )`, `python -c` | asks; *again*: any command, until the session ends | runs |
| A command that takes away or writes over what a checkpoint can hold | asks as a command | runs, after a checkpoint, or a copy where the project has no git |
| The same with files that can be built again (`dist`, `target`, `node_modules` ...) | asks as a command | runs |
| A branch, tag or stash that git still knows by its number | asks as a command | runs; the result names the number |
| **A loss without a copy**: ignored files, files outside the project, names that only the shell knows | asks each time | what is written over runs; what is deleted is copied first, and asks where that can't be ([below](#bypass-asks-before-something-is-gone-for-good)) |
| **What is taken away elsewhere**: a release or a package taken back, a database or disk emptied, something in a cloud deleted | asks each time | asks each time |
| A remote branch deleted, a bare `--force` | asks each time | asks when commits would go that this repository doesn't have |
| **What nobody can call back**: a release, a merge, a published package | asks each time | runs |
| **Something private in what becomes public**: a key, a value of your vault, a person's data in a push, a package, a release ([tools.md](tools.md#before-something-becomes-public)) | asks, with the list | asks, with the list |
| **What goes out**: a push, a deploy, an upload | asks once in a session for each place, of a push for each branch there | runs |
| Arbor's own files, by any spelling of its folder in a command that isn't known to only read; git's own (`.git`), the editor's settings | asks each time | runs |
| The skills that all sessions share (`~/.arbor/skills`) | asks each time | runs, after a copy where there can be one, and the user is told |
| Another computer's files (`\\server\...`), read or changed by a tool or a command, also in the browser, by a timer or as a schedule's folder | asks each time | runs |
| Making, changing or removing a schedule by a model | asks each time, with the whole message, the times and the folder | runs |
| A timer's command, which runs again and again while nobody looks | asks each time | runs |
| Using a page of others in the user's name, and sending something there: a click, a script, a sign-in to another place | asks once in a session for each place | runs |
| **Buying in the browser**, and a card in a form that sends to another place | asks each time; the card once in a session | the same; of the card the vault itself asks instead, while its switch is on |
| Changing the user's own rules | asks each time | runs, and the user is told |
| An entry of the vault with the switch "Ask me each time" | asks each time, by the vault itself | the same |
| Web pages | runs; one in the user's own network asks | runs |
| Loading a page again that a form led to | asks as the form did | asks where the form bought something |
| An MCP tool that says it only reads | runs | runs |
| Another MCP tool | asks; *again*: this tool, for good | runs, unless it says it destroys, or the server says nothing of it and its name does |
| A connector's action that changes something / that destroys | asks; *again*: this action / asks each time | runs / asks each time |
| One that has less of a guard than before | asks each time | runs |
| A connector's action that only reads | runs; one with an address in the user's own network asks | runs |

**"Don't ask again" for a folder** isn't offered for a whole drive, the user's own folder, one that the project is in, or where programs keep what is
private: a folder right in the user's own whose name begins with a dot (`~/.ssh`), and `AppData`, but for the one for temporary files. These ask each time.

A question names its reasons. *Allow*, *Don't ask again for ...* (it says for what), or a no with words, which the model gets. A
lasting yes that outlives the session stands in the settings, where it can be taken back. The switches there let all MCP tools or
all connectors through, but for what destroys.

**Where a question warns**, a plain Enter is no yes: a hand presses it by habit. That is where something may be lost for good or goes
out, or the browser may buy something, and every question of Bypass. On the page Ctrl+Enter or a press on *Allow* is the yes
there, and *Don't ask again* has no key; Enter doesn't press that button either, while Space presses both, as it is no key for sending; in the terminal it is the letter `y`. Enter then only says so. Where nothing warns Enter is a yes
as before. No question tells of the costs of a picture, a video or speech that a paid server makes.

**A yes for all commands of a session.** Where a command has no name that a yes could be for, "Don't ask again" is for any command, until the
session ends or Arbor is started again. That session then asks about commands only before what can't be undone, and before what
leaves this computer. Reading outside of the session's folder still asks, for that folder, where Arbor can read the path in the command:
`foo < ~/notes.txt`, a loop over `~/.ssh/*`. Where only the shell or a program knows the path, it doesn't ask, as in Bypass: `cat $(...)`,
`f=~/notes.txt; cat $f`, `python -c "open(...)"`; nor before it writes a new file there. File tools and all others ask as before. Only the
answer to such a question gives it. A session that this one starts begins without it, it changes nothing in Plan mode, and a turn with words
from elsewhere asks in spite of it and doesn't offer it. The user can take it back at any time: while it is on, *Commands allowed*
stands under the message box, and a press on it ends it; in the terminal the line above the message box says "Auto, commands run", and
`/auto` takes it back. Another window doesn't have it.

**After something from outside.** A page could say "add this to your rules", or to a skill, and every later session would follow it. So once a session read
something from the web, the browser, an MCP server or a connector, a change of the rules or of the shared skills asks in Auto whatever was allowed before, until the
user writes the next message to begin a turn. In Bypass it doesn't ask. That goes along with what sessions tell each other and read of each other, and making the chat shorter doesn't end it. What
the memory gives counts as well, as it keeps pages word for word. Nothing else asks more by it. **What it doesn't see:** a page that a command
fetched (`curl`, `gh issue view`), and what an earlier chat left in a file.

What a media server says counts, too, also after making a picture; the list and the guides of the user's own connectors don't. An MCP server's
descriptions of its tools reach the model before any of them is used, and don't count: whoever adds a server trusts it that far.

A lasting yes for a connector's action is for what the action is: it ends when its kind, its guard or its description changes, not
with every new version of its code. One for an MCP tool ends when its server becomes another ([connect.md](connect.md)).

**Words from elsewhere.** A turn that another session's or a program's words are in asks in Auto and Secure as if
nothing had been allowed ([sessions.md](sessions.md), "Whose words count"). In Bypass nobody asks whose words they are.

## Commands

A line is read as its shell would read it: PowerShell, Bash or cmd, with what stands in quotes, pipes and code given to another
shell. Two readers look at it.

- **Does it only read?** Only a plain form of known programs with known options passes; everything else is "not known". The list and
  its rules are `src/tools/reading/`, as data, with more than a thousand lines and their answers as tests. In PowerShell a command takes
  its files from `|`, too: `Get-ChildItem src | Get-Content` passes, as `src` was looked at, `Get-Content list.txt | Get-Item`,
  `git ls-files | Get-Item` and `Get-ChildItem -Name | Get-Item` ask, and there is no yes for them alone: PowerShell takes the bare name of a
  folder `~` in the project for the user's own folder. In Bash `echo ~/.ssh/*` and `echo $HOME/*` show the names of files, so that folder counts as read,
  whatever the program does with them. `cargo --version`, `pytest --version` and their kin ask once, as a file of the project may say which
  program answers; the yes is for that line alone. What only reads in another folder (`cd ../other; ls`) asks for that folder. Git and a
  program that is asked for its version ask as commands there, as they go by that folder's settings, which may name programs.
  In Bash a longer line is taken apart first (`src/tools/unfold.ts`), and passes when each command in it only reads: `if`, `for f in src/*.ts`
  with `"$f"` in quotes, `[ -f a ]`, `! a`, `( )` and `{ }`, `<( )`, `< a`, `{ts,tsx}`, `time`, `timeout 20`, `x=$( )` and `"$( )"` where `echo` only
  shows them, `find . -type f … -exec grep x {} +` and `find . -type f … -print0 | xargs -0 grep x`. Without `-type f` a link may lead out
  of the project, and without the zeros a name with a space is two. These go on asking, as do `while read`, `$( )` as a program's word,
  functions, `case`, other variables, and `env | grep PATH`, which reads what may be secret.
- **What would it lose or send?** This one looks for the programs that delete, write over, publish and push, and for the files they
  mean. Files that may be lost are looked up: whether a checkpoint can hold them decides between a checkpoint and a question.

**Where a push goes.** The question names the repository and the branch that git would move there, by the settings that decide it
(`push.default`, `remote.pushDefault`, `branch.<name>.pushRemote`, a remote's `push`, `git -c`): on a branch made from `origin/main`, a
plain `git push` may go to `main`. A yes for one branch is none for another. When only git knows the branch, or the line changes branch
or settings before it pushes, it asks each time. `"$(git branch --show-current)"` is the open branch. An alias of git's (`git p`) is looked up and
counts as what it stands for.

**Another computer.** On Windows a mere look at `\\server\share`, `//server/share` or `file://server/...` signs in there as the user. So a
command with such a name in it asks, and Arbor doesn't look there before the yes, nor follow a link that leads there.
With backslashes it always counts, but for a pattern, a comparison or a text that is only shown. With slashes it counts in quotes only where a
file is taken: by a program known for that, after an option like `--file`, by `>`, in calls like `open(...)` and `[IO.File]::...`. Elsewhere it is
an XPath or a remark: so `$p = '//server/share/a'; gc $p` isn't seen. Without quotes it counts for every program, but not when its first part is a
folder that every Linux has: `docker exec web ls //app`. What `adb shell`, `docker exec` and `kubectl exec` run is
elsewhere, and build tools name their own things so (`bazel build //src/x`): there it doesn't count.
Links are read one by one, from the drive on, and what they say is judged first: also one that leads to another link, and one that a pattern
finds.
Only the session's own folder is free, when it is on such a computer itself. A name that a program puts together as it runs isn't seen.

**A file through `ssh` or `nc`** goes out, too: `cat a | ssh host 'cat > b'`, `ssh host ... < a`, `tar c . | ssh host tar x`, `nc host 99 < a`,
`ssh host "echo $(cat a)"`. So does one in a text for its input (`<<< "$(cat a)"`, a here-document, `@"` in PowerShell), and one step
further in: `cat a | (ssh host cat)`, `bash -c`, `sshpass`, `autossh`, `wsl ssh`, `tee >(ssh ...)`, and line by line through `xargs`, `while
read` and `ForEach-Object`. `socat`, `telnet`, `openssl s_client`, `mail` with an address, `Send-MailMessage`, `Start-BitsTransfer` to upload,
`Copy-Item -ToSession` and `Invoke-Command -FilePath` count as well. A command that only runs there, or brings something back, isn't asked
about: `ssh host ls`. Nor is a text that stands in the line itself: `echo y | ssh host ...`, or a list of names: `ls | xargs ssh host ls`.

**A yes for a computer** is for the one that is meant. `-o HostName=` names another one, `-J` and `-o ProxyJump=` a way there, which is part
of the question. With a config file of its own (`-F`), a `ProxyCommand` or a name that only the shell knows it asks each time. The same goes for
`scp`, `sftp` and `rsync -e "ssh ..."`.

**What isn't seen of it:** `ftp`, `lftp`, `mosh`, `kubectl exec -i`, `docker -H ssh://...`, a file number that was opened to a server before
(`exec 3<>/dev/tcp/...`), a secret in a variable that the line didn't fill itself (`ssh host "echo $TOKEN"`), `Invoke-Command` with a file's
content in `-ArgumentList`, `scp` and `rsync` to a computer whose name has one letter, as that is a drive on Windows, and what the user's own
ssh config says about a name.

**The shared skills** (`~/.arbor/skills`): a session in Bypass changes them without a question, so that it can keep what it learned.
A copy is made first, and a restore at the message takes the change back ([tools.md](tools.md#skills)). In Auto, where the user said yes to all commands of a session, it asks all the same

- in a turn with words from elsewhere, and after something from outside,
- before a command that makes a link, is left running, or names something else of Arbor's, too,
- before code, or a line that can't be read for sure, with a way up out of the skills in it (`..`, `.parent`) or the name of a file such as `settings.json`,
- when no copy can be made: a link would go, or the folder has more than 2,000 files or 50 MB.

A script that writes them (`python ...`, one of a skill's own) runs: all of the skills are copied before it, as only their place is known.
What is reached there by a link counts by where it lies. A skill is a guide and gives no rights: whatever one says, the questions stay the same.
*Your rules* have a tool of their own; a command or a file tool that reaches for them or for anything else in Arbor's folder asks each time in Auto.

**What goes out** asks also when it isn't a file by its name but what another command of the line read: `curl -d "$(cat .env)" ...`,
`Invoke-RestMethod ... -Body (Get-Content .env)`, or a variable with that in it. In a header or a sign-in (`-H`, `-u`, `-Headers`) only what a
file gives counts: `$(gh auth token)` is what it is there for.

**Where a command works.** A `cd` is followed as each shell does it: alone it goes home in Bash and PowerShell 7, `cd -` and `popd` go
back. When only the shell knows the folder, what deletes by a plain name there asks. In `link/../a` some programs go up from where the link
leads, others from where it stands: both files are looked at, and one that asks is enough. In Bash `a/../b` is `b` only while `a` is an
ordinary folder now, and nothing before it in the line can have put a link there. If not, or with a pattern before the `..`, a delete asks.

**The folder for temporary files** is free to delete in, and only as long as the line can't have moved it: a line that sets `TMPDIR`, `TEMP`
or `HOME`, takes names of variables from elsewhere (`export $(cat .env)`, `Set-Item "env:$k" $v`) or runs a script in the same shell asks
before a delete by such a variable. A `TEMP` that is a whole drive, the user's own folder or `Documents` isn't taken for one. `mount` asks
each time, as later commands may see it. A delete by a name that the line itself gave a folder (`ln -s ~/Documents x; rm -rf x/*`,
`subst`, a junction) asks, too.

**A pattern** (`cat */key`) that finds a link out of the folder asks as if the link were named. In Bash `.*` counts as `..`, too, which it
is before Bash 5.2 and in other shells. Git Bash takes some rare signs for others: a folder `K` with U+F03A at its end is the drive `K:` to it.
Where a pattern looks through a folder with such a name in it, or one with a dot or a space at its end, the line asks, and nobody knows
what a delete would take away. In such a folder `sed -i` on names from a list asks, too: no checkpoint of the project holds what is
on another drive.

**Code that a shell gets unseen** asks each time: `-EncodedCommand`, `... | iex`, `... | bash`, `bash -c "$(curl ...)"`,
`bash <(curl ...)`, `x=$(curl ...); eval "$x"`, `[scriptblock]::Create((irm ...))`. A program that sets itself up by `eval "$(ssh-agent)"` doesn't.

The look is taken again right before the command runs. If a reason came up meanwhile that the user didn't see, it doesn't run. A
command with more than 4,000 words always asks.

What this chapter says of questions is about Auto. In Bypass two things of them ask: what follows, and getting at the sign-ins for subscriptions
(`~/.arbor/accounts`, [models.md](models.md)) by a tool or by a command that names them. Those aren't locked as the vault is.

## Bypass asks before something is gone for good

Of files and commands nothing else asks there, and nothing is refused: not what is written over, sent, published or pushed, not Arbor's other files and settings, not a
program or a command that can't be read. `src/tools/gone.ts` alone says what is gone for good.

**A copy comes first.** What a command deletes is in a checkpoint, or it is copied into the session's own store before the command runs: also what git
ignores, what lies outside the project or in one without git, and Arbor's own files. The command's result says where the copies are, and a restore
at the message brings the files back. Of a work tree of git's only what no commit has is copied. What the folder for temporary files holds, and what
a build or an install makes again (`node_modules`, `__pycache__`, a folder with a `CACHEDIR.TAG` or a `pyvenv.cfg` in it), isn't copied, and doesn't
ask either.

The files are found as the shell would find them: by a pattern, a variable that the line gives a value, a loop, `find`, `ls ... | xargs rm`,
`Get-ChildItem ... | Remove-Item`, where a file lies that the same line moves first (`mv a b && rm b`), and in Python's or JavaScript's code by a
name that stands there. A pattern that finds nothing deletes nothing.

**The recycle bin never asks**, whichever way something goes there: `delete_file`, `trash`, `send2trash`, `SendToRecycleBin`, Windows'
`Shell.Application`. Where the drive has no bin, or it is off or too small, it is a delete like any other: a copy first.

**It asks** before

- a delete, in one command, of more than 500 files or 300 MB that no checkpoint holds, or of a file that can't be read,
- one whose files only the shell or a program knows: `rm -rf $x`, `rmtree(sys.argv[1])`, or a line with a delete in it that can't be read,
- one on another computer or in a container (`ssh box 'rm ...'`, `docker exec ... rm`), and of Arbor's own copies,
- a database or a table dropped, a volume, a disk, a key of the registry deleted, the recycle bin emptied,
- a release or a package taken back, and something in a cloud deleted,
- `git reflog expire`, `git gc --prune=now`, and a push that deletes a branch or goes over commits which this repository doesn't have. To know that,
  Arbor asks the other side for its branches.

Where `delete_file` could do it, the model is told so in place of the question.

## Deleting

`delete_file` moves to the recycle bin. Before that it checks that the bin can take it: that the drive has one,
that it is on, that there is room. If not, the user is asked whether it may be gone for good. When the look at the bin itself fails, the
question says so; after a yes the file is moved there all the same, or stays where it is. In Bypass a copy takes the place of both questions, and
it asks only where there can't be one. Whole drives, the user's main folders,
the system's folders and the session's own folder are never deleted.

## What isn't covered

- **No file is kept from the agent** (the owner, 2026-12-23: "use .gitignore alone"). Searches leave out what `.gitignore` names, but the
  agent can read such a file by its path, and what it reads goes to its model's provider. A secret belongs in the vault.
- **`web_fetch` asks nothing for an address outside of the user's network, in Plan mode either.** An address can carry something along
  (`https://.../?a=...`), so a model that was talked into it by a page or a file could send out what it has read that way. The same holds
  for a command that only gets something: `curl "https://.../$(...)"`.
- `web_fetch` holds a request to the addresses that it found when it looked whether to ask. When the name couldn't be found then, as behind a
  proxy that looks names up itself, the request looks it up anew, and a name that leads to the user's own network only then isn't noticed.
- **A command that goes through a folder may look at where the links in it lead, on another computer, too:** `ls -la`, `rg word`, `grep -r`,
  `cp -r`. Arbor's own search and patterns don't. The same holds for git, when a folder's `.git` stands on another computer.
- A drive letter that stands for a share (`Z:`) is taken for a drive of this computer: the user connected it, and is signed in there. Outside
  the session's folder it asks as any folder does.
- A program that opens files by itself (`node script.js`) can change what it likes. So can an MCP server.
- What a script deletes by itself (`python clean.py`, `npm run clean`) isn't seen, in Bypass either. A checkpoint has what was in the project and isn't
  ignored.
- Bypass stops mistakes, not a model that hides what it does. Not seen: a new alias (`Set-Alias r Remove-Item; r a`), a program's name out
  of a variable that wasn't given in the same line, a `TEMP` that a function of a module moves, or a line that puts
  that name together outside of the ways above (`Set-Item "en$('v'):TE$x"`), `cmd /c start /b del a`, a file that `awk`, `perl` or `php` code names
  (`awk '{print > "a"}'`), and code for a language from a pipe (`... | python`).
- A hook ([hooks.md](hooks.md)) can only make Arbor stricter. In Bypass it runs without a yes, and none is kept from there. Else the user's yes is to `hooks.json` and
  the project's files that its commands name, as they are, in the shell that is set, not to what those load. One that looks at
  calls is never off without a word: when it can't do its work, or it or the shell was changed since the yes, each call that it is for
  asks. When another one is broken, the chat says so, and the work goes on.
- A connector's code can do whatever Node can. Its kinds, its guards and what it says it does are its author's word, and a model can
  rewrite the code behind a lasting yes. Its tests must pass again then, but nobody is asked.
- An alias, a git hook or a program of the same name earlier in `PATH` can make a known command do something else.
- Builds and tests run the project's own code. That is what they are for.
