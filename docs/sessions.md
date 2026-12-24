# Sessions

A session is one chat with one model in one folder. It has a mode (Plan or Act), a way of asking (Auto or Bypass, see
[asking.md](asking.md)), a level of thinking, and a project if the user gave it one. All of these are its own: a change in one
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

A session without a project works in the folder that is open in VS Code, or where `arbor` was started.

## Messages

- **While it works**, a message waits and goes in at the next step, not at the turn's end. Until then it can be taken back into the
  message box.
- **Stop** ends the turn at once: the request, the running calls and what they started. What waited stays, and goes in with the next
  turn.
- **Files** given with a message are kept as they were when it was sent, in the session's own folder.

## Sub sessions

A model can start a session (`start_session`) for a piece of work, on another model if it wants, and goes on or ends its turn. When
the new one is done, its last answer comes back as a message, whether it finished, failed or was stopped.

- It starts with what it is told, and knows nothing of the chat that started it.
- It may do no more than its parent: Bypass only if that has it, Plan if that plans. Work in another folder asks first.
- Three levels at most, five starts within ten minutes, six messages within one, so that sessions can't keep each other busy for
  ever.
- The user can start one too, from the list of sessions, and can talk to any of them.

Any session can read what another one said last, and send it a message (`list_sessions`, `read_session`, `send_to_session`). The
answer comes as a message as well; nobody waits in a loop.

**Whose words count.** A message from a session's own sub session or parent counts like the user's. Words from any other session,
from a timer that such words led to, or from another window do not: until the user writes again, that turn asks also in Bypass, and
a lasting yes given in it ends with the user's next message. The same goes for a parent in Auto that writes to a sub session in
Bypass: it can't have things done there that it would have to ask for itself.

In Plan mode a session sends messages only to its parent and to sessions that plan too. Otherwise another one would make its
changes.

## Going back

Before each message the files are kept as they are ([tools.md](tools.md), "Checkpoints"). At any message of theirs the user can go
back to before it: the files, the chat, or both. Of the files only what this session did goes back; the chat names what stayed as it
was. The restore itself can be undone until the chat goes on. The chat's file keeps
everything; going back is a line in it, too.

## Several programs

Each window has an engine of its own on the same folder. A session is worked on by one program at a time, the one that has claimed
it. A message sent to it from another window waits in its folder and goes in at its next step. All windows see the same list, two
seconds late at most. A program that crashed holds nothing: after a minute and a half without a sign of life another one takes its
sessions.

## Tasks that come along

- **Arbor's example**: a made-up hat shop with two bugs. A recording of a finished run can be read before there is any model. The
  live run uses the browser, mends the shop and has a second session look at the change.
- **Check my PC** (Windows) and **Check my Linux** (a server over ssh, or WSL), both in the project *Health Check*. Each has a
  script that only looks, and a guide with what each finding means, its fix, how to undo that, and what is never done. The agent
  shows a table, asks which to fix, fixes one at a time and looks again. They always start in Auto.

A task's files are copied fresh for each run. What the run before left is kept aside, once.
