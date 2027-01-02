# Sessions

A session is one chat with one model in one folder. It has a mode (Plan or Act), a way of asking (Auto, Bypass or Secure, see
[asking.md](asking.md)), a level of thinking, a limit from which on
its older part is put away ([turn.md](turn.md)), if it was given one, and a project if the user gave it one. All of these are its own: a change in one
session changes no other one, but the model chosen last is the one that the next new session begins with, unless the settings name
one.

It works on without a page. Whoever closes its tab closes a view, not the work.

## States

| State | When | Mark |
|---|---|---|
| Rests | Nothing to do | Dot, or its provider's icon |
| Works | A turn runs | Turning ring |
| Waits for you | A call needs a yes, a question an answer | Full diamond |
| Waits for others | Its turn is over, but a sub session, a command left running or a timer will wake it | Empty diamond |
| Failed | The last turn ended with an error | Cross |

## Projects

A project is a name and a folder. A session made in it works in that folder and is listed under it. A session can be moved to
another project; it goes on in the folder it has. Removing a project leaves its sessions.
*Look for private things* in its menu shows what should not become public ([tools.md](tools.md#before-something-becomes-public)).

A session without a project works in the folder that is open in VS Code, or where `arbor` was started. Where neither is, **a new session gets a
folder of its own** in `Arbor` in your own folder, or in the one you choose in the settings (*Sessions*):

- It is made with the first message and not before, and has its first words as its name: `Arbor/Fix the login page`. What Windows takes in no name is
  left out, letters of any language stay, and a name that is taken gets a number.
- It gets git by itself, if there is git on this computer, so that *Rewind* can take its files back.
- When the session is deleted the folder stays, unless it is empty and no other session works in it.

The page of a new session says which folder it is, and *A new folder for it* chooses that also where one is open.

**Cards on that page** show what one can begin with, each with a drawing (`page/pages/cards.tsx`, the drawings in `page/cards/`). They come once there is
a model, stand over the message box, and not on the page of a new sub session. At most eight are shown, in this order, and only what works here:

| Card | What a press does | Shown |
|---|---|---|
| Learn Arbor | Begins the lesson | Until you have a session of your own, apart from the tasks below |
| Build a small app | Writes the beginning of the request | Always |
| Work on my files | Asks for the folder | Always |
| Look something up | Writes the beginning | While web search is on |
| Ask about a file | Asks for files and puts them into the message | Always |
| Write something | Writes the beginning | Always |
| Make a picture, Make a short clip | Writes the beginning | When a server makes them for the chosen model, by what Arbor knows already |
| Find a bug | Writes the beginning | Always |
| Check my PC | Begins that task | On Windows |

Nothing is sent by a card that writes a beginning. What was typed stays behind it, another card changes only the first one's words, and the keyboard is
in the message box behind them. *Ideas to start with* under the cards opens the list of all [tasks that come along](#tasks-that-come-along).

## Messages

- **While it works**, a message waits and goes in at the next step, not at the turn's end. Until then it stands over the message
  box: *Edit* takes it back into the box, *Remove* takes it away.
- **Send now** doesn't wait for the step: the answer, the calls that run and a question that waits are broken off as by *Stop*, what was written until
  then stays, and all that waits goes in, in its order. The same turn goes on with it. While the chat is just being made shorter, it goes in right after that.
- **Commands** come up as soon as you type `/`. Arrows choose, Tab or a click fills one in, Enter runs it. `/help` says all of them, `/models birch` opens the
  list of models with those that have *birch* in their name, `/model birch` takes that model when it is the only one, `/plan`, `/act` and `/permission bypass`
  switch the session, `/compact` makes the chat shorter, `/rewind` goes back, and `/advisor` asks a stronger model one question. Within a sentence only those
  come up that the agent can run itself. Any other word after the slash goes to the agent as it is: so a skill is called.
- **Reading further up** nothing moves under you. A round arrow leads back to the end with one press, and from then on the chat follows again; a
  message that you send leads there too. A dot on it says that something new came; *Waiting for you* stands beside it while a question is below.
- **Pictures** that you paste, drop or pick stand in the message box as pictures. A press on one shows it over the whole window, to draw on
  with a red, yellow or blue pen; *Take back* or Ctrl+Z takes the last line away. However you close it, the drawing stays: the message then has a
  new picture, and yours is never written to. Until Arbor's page is closed the lines can still be taken back. In the chat a picture that was sent
  is shown too, and a press opens it.
- **Your own messages** are drawn formatted as the answers are, but the end of each line stays where you typed it. What you send is what you typed.
- **A command** is there whole in its opened step, wrapped, to mark and to copy, also one that you rejected.
- **What woke the session** has a head of its own: *Timer* with when it was set and its note, *Command* with how it ended, after how long, its line, the
  end of its output, and a link to all of it.
- **Copying a whole message:** the button under it, or the right mouse button on it. *Copy the message* keeps its look for Word and mail, and
  gives its Markdown to what takes plain text only. *Copy as text* leaves the marks out, *Copy as HTML* gives the HTML itself. Pictures go as
  their names. Over a link stands the browser's own menu, over what is marked *Reply* and *Copy*.
- **A file named in the chat** has a menu of its own, by the right mouse button or the menu key: in an answer, in the rows of what was read or
  changed, in the list of changes over the message box, and on what goes with a message. *Open*, *Show in Windows Explorer* (in Finder, or in its
  folder on another system), *Copy the path*, which is the whole one, and *Copy the name*. Of a file that isn't there now only the last two can
  be used. A picture keeps the browser's own menu.
- **Reply to a piece:** mark text in the chat and press *Reply* beside it, in the menu of the right mouse button, or by the key R. The
  piece goes above the message box with a line of its own for your reply. Several can be collected, changed and taken out; Enter in the
  box sends them all as one message, each as a quotation (`> ...`) with your reply under it, then what stands in the box. They are kept
  with what is typed, also after a new start. In the message that was sent a press on a quotation shows where it stands in the chat; of
  a long one a few parts are looked through at each press. A piece counts as your own words, also one of a web page or of a command's
  output: read it before you send it.
- **Reply to a picture, a video or a sound:** the button on it, while the mouse is over it, or *Reply* in the menu of a file's name. It becomes a piece
  like any other, shown small. The message then quotes the file's path, or the page's address, and the file goes with it, so that a model that sees pictures sees this one.
- **What the agent shows you** stands large in its row, under its caption: a photo, a video, a sound, or the picture of a web page or an HTML file. A press
  on the picture of a page opens the page itself in a tab of Arbor's browser. The model gets none of it, only that it was shown.
- **While a command or a step waits for your yes**, what you send rejects it and goes along as the reason. As soon as you type or have
  marked a piece, the message box says so.
- **Stop** ends the turn at once: the request, the running calls and what they started. What waited stays, and goes in with the next
  turn. The same goes for a turn that fails. With a hook that looks at messages ([hooks.md](hooks.md)) it goes on waiting where it can be
  taken back, as the hook has to look at it first.
- **How much the chat shows** is chosen under it, for all chats at once: *Simple*, *Steps* or *Everything*. Who begins with Arbor has
  *Simple*, who had sessions before there was this choice has *Steps*. It changes only what you see: the model gets the same, and the
  chat keeps all. Your place in the chat stays when you change it.
  - *Simple*: the answers, and between them one line in plain words for the work, as "Changed 2 files, ran the test command, it ended
    without an error". A click opens it to its steps, at its place. It says only what Arbor knows: what was called, how often and how it
    ended, not whether it was any good. What goes on and what went wrong stand first, as in "One command failed, 2 more ran after it" or 'You said no to one command ("ssh example.com make")', then what left this computer;
    the rest in the order in which each thing happened last. "Without an error" is not said when a file was edited after the tests.
    A line that is too long for the window is cut at its end: point at it, or reach it by the keyboard, and a tip has all of it.
  - What leaves this computer is in that line, too: "sent data to example.com", or "may have sent data to ..." when the command failed,
    was stopped, still runs beside the chat, or ended well without telling so of that part, as with a pipe, an "or" or a command inside another. Where Arbor sees no place, a few known programs are named where a command begins with them, as
    "used ssh" or "may have used ssh": a plain `ssh` or a download has no place there. When nothing of it is said, that doesn't mean that nothing left: what a script sends isn't seen.
  - *Steps*: a line for each step, with the changes in files open. *Everything*: commands and what they said, all open.
  - *Commands and what they said*, *Changes in files* and *Times and speeds* can be turned on and off by themselves; the choice is then
    called *Own*. With the times and speeds stands also how long the last turn took, without the time in which it
    waited for you, and what the last request cost: *Simple* doesn't show them.
  - *Context: how full it is* is a switch of its own, on from the start, which no view changes: the bar and the number beside the
    button that sends. Switched off, a bar without the number still comes when only 5 % of the window are left before the older part is
    made shorter.
  - A press on the bar says what fills the context, and from where on the older part is made shorter. There a session gets **a limit of its
    own**: by a press on a quarter, half or three quarters of the window, or typed, `120k` or `60%`. *Default* takes it away. Nothing leaves by the
    change alone: the card says whether the older part goes with your next message or at the next step, and when a limit is too low
    or too high to count as it stands. The line in the card has two grips for the same: the dark one is where the older part leaves, the coloured one how
    much of the chat's end stays word for word then, with the time that the server takes to read it anew. *Default* gives that back to the settings. Below it stands what becomes of the older part in this session: *Summary*, which the model writes, or
    *Slide*, where it is taken out at once and the model can look it up. More in [turn.md](turn.md).
  - What asks you something, notes and errors of the turn, pictures and sub sessions stand by themselves in every view, and a question
    shows the whole command.
- **What the model thinks** is folded to one line, or in *Simple* part of the line for the work. The switch *Thoughts* under the chat opens it in every chat, while it is written and
  after; what you fold or open by hand stays so. It changes only what you see, not how much the model thinks.
- **How much the model thinks** is chosen beside its name, among the levels that this model has. One that can only think or not has a switch there, one that
  leaves no choice has nothing. In a narrow window the level is a sign alone, and its tip says it.
- **When the chat can't be read or saved**, as the disk is full for example, the chat says why. That can't be kept in it: once
  the next turn has begun, it is gone when the page is loaded again.
- **When Arbor closes** while a session works, that is a Stop: what waited for its next step goes into the chat, and stands there without an
  answer until the user writes again. What had to go on waiting is kept in the session's folder: for a hook that has to look at it, after a
  *Not now* to messages of other sessions, or for another window that works on the session. After the next start it is shown as waiting
  again, with the session's chat. It begins nothing by itself: it goes in with the next turn, before what is written then, or can be taken
  back. When the chat is only made shorter, it goes on waiting.
- **A file in that folder that is no message** as Arbor writes them is put aside, into `inbox.odd/`, and the chat says so.
- **Files** given with a message are kept as they were when it was sent, in the session's own folder.

## Sub sessions

A model can start a session (`start_session`) for a piece of work, on another model if it wants, and goes on or ends its turn. When
the new one is done, its last answer comes back as a message, whether it finished, failed or was stopped. When one that failed is tried
again before Arbor is closed, its parent hears of that end, too.

- It starts with what it is told, and knows nothing of the chat that started it.
- It has the permission of its parent (Bypass, Auto or Secure), or a lower one that the model asks for with `permission`. A higher one is refused, with the
  reason. It plans if its parent plans. Work in another folder asks first.
- Its model may be named by its name alone, as in "Opus 5.5": it is looked for on every provider, and when several fit equally well the model
  that asks gets their list instead ([models.md](models.md)).
- Three levels at most, five starts within ten minutes, six messages within one.
- After 200 messages from other sessions without a word of the user, a session asks them whether it should go on, so that sessions can't keep
  each other busy for ever. After a no it rests, and what others send waits until the user writes there. Writing there is a yes, too.
  `arbor -p` has nobody to ask: there it rests. The count begins anew when Arbor starts.
- The user can start one too, from the list of sessions, and can talk to any of them.

Any session can read what another one said last, and send it a message (`list_sessions`, `read_session`, `send_to_session`). The
answer comes as a message as well; nobody waits in a loop. **Nobody writes upwards:** a message to a session that may do more than the one that
writes is refused, with the reason, and `list_sessions` says so before. Only the session that started this one always gets its answers.

**Whose words count.** What a schedule sends are the user's own words, written beforehand: what they allowed for good counts
there. A message from a session's own sub session or parent counts like the user's. Words from any other session, from a timer
that such words led to, or from another window do not: until the user writes again, that turn asks as if nothing had been allowed, and a lasting
yes given in it ends with the user's next message. If such a turn failed, its words are still unanswered: the turn that goes on with
them asks as well, also when the user writes something. All this holds also for a message from another window that says it is the user's: any
program could have written it. The files that it names don't count as given by the user. All this is for Auto and Secure: a session
in Bypass asks before the same things, whoever wrote.

A message that waited when Arbor closed asks more for the same reason, also when the user wrote it. It lies in a file, and a command that an
agent runs can write such a file, too, and read whatever Arbor could sign it with. Taken back into the message box and sent again, it is the
user's.

In Plan mode a session sends messages only to its parent, to its adviser and to sessions that plan too. Otherwise another one would make its
changes.

## An adviser

`/advisor` and a question has the agent ask a stronger model. The agent can do that by itself, too, when a decision is hard to take back or two tries
have failed. The adviser is a session of its own below the one that asks, without tools, rules or a folder of yours: it gets the day and what was written to
it. So it learns less than the session's own model does, but what the agent writes, it reads.

- **Which model** it is says one setting for all sessions (*Models*, *Adviser*). While it is empty, the first question brings up your models; what you
  choose is kept, and the question goes out. `/advisor provider/model question` asks another one, for this question only.
- **You write to your agent, not to the adviser.** The agent makes a question of it that can be understood without the chat. The answer comes back
  as a message, and the agent holds it against what it sees. A session has one adviser for each model, which remembers what it was asked. What you write in
  the adviser's own chat stays there, and nothing looks through it first.
- **Before its first question** the agent gets the question back with what may go out: no names, addresses or keys, but a stand-in for each. It reads
  that again when its chat was made shorter or Arbor was started anew.
- **Every question of an agent is looked through** for what is in the vault and what has the shape of a key or an address. What is found is told
  to the agent without its value, and nothing is sent. The agent puts in a stand-in and sends again; you aren't asked. No search finds everything.
- Your hooks don't run in an adviser's session, as what one adds would go out.

## Commands

What can follow a slash is one list for the message box and the terminal. `/help`, `/models` and `/advisor` are for the agent as well, by its tool `arbor`.
The others, such as `/permission` and `/rewind`, are yours alone: an agent that wants one hears that it has to ask you. In a chat that began before that tool was
there the agent asks its adviser by `send_to_session`, until the chat is made shorter; Arbor tells it so when your message speaks of `/advisor`.

## Deleting

A deleted session ends, and so do its sub sessions, which are deleted with it. Their folders go to `trash/` in Arbor's folder, whole, and
stay there until the user empties it. Copies of files from before its messages are gone.

## Going back

Before each message the files are kept as they are ([tools.md](tools.md), "Checkpoints"). *Rewind* stands at each message of the user's, under it and in
its menu; `/rewind` lists all of them. It goes back to before that message, while the session rests.

First a window says what that means, and nothing has changed by then: which files go back, and which of them go away or come again; which
stay as they are, each with its reason (something else changed it, it is unclear who did, there is no copy of it); and what no copy takes back, such as a
push or a session that was started. When files can go back, the user chooses each time: *Chat and files*, or *Only the chat*. Should more files have to
stay by the time of the yes, nothing goes back, and the window shows it anew. *Change and send again* is the same, and puts the message into the box.

Each way back leaves one note at the end of the chat: what is as it was, before which message, and which files stayed as they are. Its
*Undo* takes it back. Where files would stay as they are then, it names them first and waits for a yes. Undone, the note stays and says so. The model never reads it. A failed
turn that went with it is back as well, and can be tried again.

**Files and chat go back together or not at all.** When a file can't be written, what had gone back until then is put forth again. The same happens
when Arbor or the computer ends in the middle of it: the next start puts it right, and the chat says so.

Each restore leaves one note at the end of the chat: what is as it was, before which message, and which files stayed as they are. The model
never reads it. The last restore can be undone at any time, also after a restart, in another window of Arbor and after new messages. Those leave the
chat then, and what they did to the files goes with them where the restore was one of the files, too. Undoing can be taken back in turn: then they
are there again. A failed turn that went with the restore is back as well, and can be tried again.

Messages that wait go on waiting. A session that was started in the part that is gone goes on with its work, but its report comes into this chat only
if that part comes back. Messages from before the chat was made shorter can be gone back to like any other.

The chat's file keeps everything; going back and forth is a line in it, too.

## The history

One list over all sessions of what was done, the newest first: files that were changed, commands, what was sent where, and what the user
changed themselves. It can be narrowed down by words, by project, by who did it (a session, or the user), and by what was changed:
files, skills, rules, hooks, connectors, MCP servers, memory, schedules, settings.

- **A call has a row from when it begins**, so a crash doesn't lose it: then it is a stopped one. While it runs it isn't shown. What only
  reads, or was refused, has none. The row says how it ended, and who let it: the user just then, an earlier "Don't ask again", a setting,
  Bypass, or nobody, as nobody had to.
- **The user's own**: settings, but not how things look; model providers; a lasting yes that they took back; a restore of the files. Of a
  provider only the name stands there, never what is in it or its key. Also schedules, with all of them before and after; sessions taken out
  of the memory; connectors and MCP servers switched on and off; servers added, changed, allowed or removed, by name alone, as a key may stand
  in them; which of their tools ask; and the vault's entries, by their label alone, or by the site where the browser kept a
  sign-in. Of what a model's tool changes the call has its row.
- **What a call changed** its tool tells. Where it doesn't, the files that the call named are looked at before and after.
- **It stays when its session is deleted**, until the user has it forgotten, for one session or all. Of the oldest some go when there are more
  than 100,000.
- **What it doesn't know:** where a program sends something by itself, what was done before there was a history, and which files a
  command changed, unless the checkpoints say so at the turn's end. The vault's own values are taken
  out of the words of a row; when the vault can't be opened, the words are left out.

**Before and after.** Each change can be opened: it shows what the call did to it, else what the turn did, and whether it can be brought back.

- **One file** goes back to before the message, by the same rule as a restore: only what the session did, and not where something else
  changed it since. Not while the session works, and not when it is deleted, as its copies went with it.
- **A setting**, the user's rules among them, goes back when it still is as this change left it. After another change that one has to go
  back first.
- **Else nothing changes, and the reason is told.** Of a provider, a key, a server and a lasting yes the history only knows that it
  happened, and what another page changed is changed again on that page.
- Bringing back is a row of its own, and can be brought back in turn.

It is one file, `history.jsonl`, that all windows write under a lock. How: `engine/history.ts`.

## Sessions that a schedule begins

They are like any other, with three differences: such a session is always in Auto, it has no parent, and its first message says which
schedule it is from. What it asks waits for the user. When there is no model, or its provider, folder or project is gone, no session is
made, and whoever wanted it hears why. That goes for a sub session, too: the model that starts it gets the reason.

## A chat as a file

A chat can be saved in Markdown, as HTML or as text, by *Save as a file…* in the session's menu. It is all of it, the same in each form, also
while the session works: then as it is at that moment.

- **What is in it:** the name, folder, model and days at the top. Then each message with who wrote it and when, each answer, and each step
  as a row that opens to its detail and result. A result ends after 2,000 characters, and says so. Files stand there by their paths. It
  says where the chat went back to an earlier message, and where a summary took the place of the older part.
- **What isn't:** the system prompt, the notes in brackets, the thinking, and what was taken back.
- **Secrets aren't looked for.** One that stands in the chat stands in the file too: read it before you give it away.
- **HTML** is one file that needs nothing else. What a model, a tool or the user wrote is never a tag in it, only `http` and `https` addresses lead
  somewhere, a picture is a link to it, and the file itself forbids that anything runs or is fetched.
- **Text** has no marks. What somebody wrote is moved in by two spaces, so that only the file's own lines begin at the edge.
- **In Markdown, too, what somebody wrote stays in its place.** HTML in it is shown and does nothing, a block of code that was left open is closed, its headings
  are lower than the file's own, and a picture is a link, so that opening the file loads nothing. For that a block of code inside a list
  moves to the start of the line. In a few places, as in code that stands in a quote, "<" is to be read as "&lt;".

It is read from the disk once, from its end, and only what goes into the file is kept in memory. How: `engine/chatfile.ts`, and
`engine/chatforms.ts` for the forms.

## Several programs

Each window has an engine of its own on the same folder. A session is worked on by one program at a time, the one that has claimed
it. A message sent to it from another window waits in its folder and goes in at its next step. The window that it was sent from shows it as
waiting until then. All windows see the same list, two seconds late at most. A program that crashed holds nothing: after a minute and a half without a sign of life another one takes its
sessions.

## Tasks that come along

They stand under *Ideas to start with* on the page of a new session.

- **Start here: learn Arbor**, the first one: a lesson in six steps. Its agent reads Arbor's guide, says one step at a time (models, projects, sessions,
  sub sessions, agents that work together, the way back), and looks by its tools whether it worked. The user does each step.
- **Turn a website into a connector**: the agent finds the request behind a page and builds a connector from it, first on a practice shop, then
  on a site of the user's, only reading at first. The shop is made up and runs on this computer (`src/connect/practice.ts`). The tool
  `practice_shop` opens it, which only this task's sessions have, and puts its sign-in into the vault; password and key are other ones each time.
  It closes with Arbor. In Secure there is none of it, as that has neither vault nor connectors.
- **Ask a stronger model**: with a made-up letter the agent shows what it leaves out of a question to an adviser, and then does it for one
  of the user's.
- **Arbor's example**: a made-up hat shop with two bugs. A recording of a finished run can be read before there is any model. The
  live run uses the browser, mends the shop and has a second session look at the change.
- **Check my PC** (Windows) and **Check my Linux** (a server over ssh, or WSL), both in the project *Health Check*. Each has a
  script that only looks, and a guide with what each finding means, its fix, how to undo that, and what is never done. The agent
  shows a table, asks which to fix, fixes one at a time and looks again. They always start in Auto.

A task begins with a message that the user reads in full: it shows how one asks an agent for something, with the aim, what is there, how one
wants it and when it is done. What only the agent needs, such as names of tools, stands in a file of the task, `STEPS.md` or `GUIDE.md`.

A task's files are copied fresh for each run. What the run before left is kept aside, once.

**The guide and the news** (`src/engine/texts/`) come with the program and need no model: how to set Arbor up, with *The first time* for
somebody who has no model yet, and what is new in each version. What changes on the screen changes there, too, and a test refuses a version
without news.
