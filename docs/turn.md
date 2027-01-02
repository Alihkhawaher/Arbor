# A turn

A turn begins with a message and ends when the model answers without a call. In between it goes round: request, answer, calls,
results.

## What the model is told

In this order, and the order matters: a server keeps what it has read as long as the beginning stays the same.

1. **The system prompt**: who it is and where it works; how to work, how to use tools, how to answer; what the notes in brackets mean.
   After it come the parts' own words (the list of skills, how to look for connectors), then the rules.
2. **The tools**, with their texts.
3. **The chat.**

One and two are written into the chat's file at its first message and stay until the chat is made shorter, whatever changes around
them. A tool that comes later can be used all the same. What changes with the day or the mode stands in brackets before a message:
"Today is 2026-12-31. The user switched to the mode "act"." So does who wrote it, when that isn't the user at this moment: another
session, the session's own timer or command, a program, or a schedule of the user's, where nobody may be there to answer.

**Rules** are the user's own from the settings, then `AGENTS.md` and `CLAUDE.md`, from the repository's root down to the
session's folder, so the nearest come last. The same text under two names counts once. No other file of a project is read for rules. When
one is still there that an Arbor before version 5 read, a new chat names it and says where its content belongs.

**The agent can change the user's own rules** (`change_rules`), when the user wants something to hold from now on. New sessions follow the
change, and one that is there from when its chat is made shorter. It takes out and puts in one place of the text, as it is at that moment, 20,000
characters at most. When it asks stands in [asking.md](asking.md). In Bypass it doesn't, so the user is told:

- a line in the chat, "Your rules were changed.", in every view, which leads to its row in the history;
- **a small notice** in the corner of each open page of Arbor, with a way to the step. It goes by itself after some seconds, or by a click, and takes no
  keyboard. Changes that come close together are one notice. It makes no sound, and nothing comes up outside of Arbor's own page;
- **who wasn't there** gets a line in the chat they write in next, in any window: "While you were away your rules were changed, in "Night
  check"." It counts only when the user writes: not a script (`arbor -p`), a schedule or another session. Who only runs those is never told;
- **going back to before a message** with the files takes the rules back, too, when nothing else changed them since; its undo puts them forth.
  Going back in the chat only leaves them, and the note says so.

A changed **shared skill** is told the same way, "Your skill "deploy" was changed.", once for each call, also when the call failed, and again when
a command that was left running changed more. Skills are files: they go back with the files, not with the rules.

Each change is in [the history](sessions.md#the-history), of the rules with the text before and after, and can be brought back there. Where a secret of
the vault stood in them, or the vault can't be opened, that text isn't kept, and neither the history nor a restore can put it back. A restore says so. When the
history was forgotten, a restore leaves the rules, too. The settings page doesn't save the rules over what an agent wrote while the user typed: it says so first.

**How to work** (`WORK` in `engine/prompt.ts`) are the owner's rules for every model: read before writing, no throw-away scripts, a
tidy folder, keep the user's decisions in the project's `AGENTS.md` (in its `CLAUDE.md` only where there is no other, never in both), commit what is
finished with only its own files and push nothing unasked, try the result as it will be used, look over the changes at the end, say what was seen and not what is expected.

**The user's own system prompt.** This text stands in the settings (*Rules*, *System prompt*), where the user can change it. Theirs takes its
place, and only its place: who it is and where, the notes in brackets, the parts' words and the rules stay around it, as Arbor doesn't work
without them. Emptied, only those are left. A new session takes a change, an older one when its chat is made shorter. Only a text that
differs from Arbor's is kept, so whoever didn't change it, or went back to it, gets a later version's by itself.

## Calls

- Those of one answer run side by side when they touch different files. One that changes a file waits for the others on it.
- Each is looked at right before it runs, not when the model wrote it: the call before it may have changed what it would do.
- **Every call has a result**, whatever happens: stopped, crashed, refused, a tool that isn't there any more. Else no server would
  take the chat again.
- A long result shows its start and its end, and the rest is in a file that the model can read. All results of one answer together get a quarter of
  the room up to the limit at most: what one doesn't need, the others get. So a step is hardly ever larger than what stays when the chat is made shorter.
- The same call with the same result: after three times the model is told so, after six the turn ends.
- Names that models know from elsewhere (`bash`, `read`, `str_replace`) find the tool that is meant, and arguments that are nearly
  right are put right.

## Long chats

At 85 % of the window (a setting), or at the session's own limit, the older part becomes a summary for the model: the goal, what is done, what
is open, what is good to know. The user's own messages stay word for word beside it, and so does the newest part. **The user loses nothing**: the chat
still shows every item.

The model that has the chat writes the summary, by a request that begins like all others, so its server has read nearly all of it
already. When no model can write one, it is put together from the chat itself. *Make it shorter now*, beside the message box, or
`/compact` in the terminal does it at once.

**A session's own limit** is a number of tokens, for a chat that should stay quick although its model could read more. It belongs to the session, as
the model does, and a sub session on the same model begins with it. It can be changed at any time, and nothing is made shorter by that alone: at
rest it counts with the next message, in a turn at its next step. What counts is held where a chat can work:

- not below what the chat begins with (system prompt, rules, tools) and 30,000 tokens more. That is room for the summary, the user's own words, the newest
  part, and work until the next summary. A lower limit isn't refused: it counts as this one, and moves up with a longer beginning;
- not above 95 % of the window. Where the window is too small for both, the setting counts;
- a model whose window nobody knows can have one, too. Without it such a chat is made shorter only when the server refuses it.

**How much of the newest part stays** word for word is read anew by the server after the cut. So it goes by how fast that one reads: what it reads in half
a minute, but not less than 30,000 tokens, and never more than a quarter of the room beside the beginning. How fast it is say the newest ten requests with
something new to read, of this chat, then of others on the same model; a long one counts for more. The settings can have a number instead, for all sessions, and each session its own, up to half of that room. The card about the context
says what counts, and the cut goes by the same number.

**Sliding** is the other way, chosen for a session in the card about the context (*Slide*), and handed to a sub session on the same model. The
older part is taken out at once, and no model is asked for a summary. It is meant for long work on a server that reads or writes slowly: the summary
costs such a server minutes. In its place stands a note of Arbor's, a third of the room at most:

- the user's own words, as beside a summary, and the newest plan, whole up to 12,000 characters where there is room. One that is cut ends with the
  number that has all of it;
- the reports of sub sessions while others still work, or until the user's next message: the newest up to 8,000 characters, the others 1,500. Then a line each;
- a summary that stood there before, for one cut. Then its number;
- in a line each, as far as there is room: files changed, messages from others, the last answers and steps.

Each has its number, and `look_back` gives the model all of a number: a message, an answer, a call with its result. It reads this chat alone, as it
still stands: nothing that was taken back, nothing that a hook kept from the model. A word where the model was says that the cut was made just
now; after *Make it shorter now* it stands in the next message. What the model doesn't have is why something was decided and what failed
already, unless it looks: that is what a summary is better at, so it stays the default.

- **Between two cuts nothing changes**: each request is the one before with more at its end, byte for byte, also after a restart. So a server that keeps
  what it has read only reads what is new. After a cut it reads anew what stands behind the system prompt and the tools: the note and the newest part,
  as a rule less than two thirds of the room.
- The exceptions are those of every chat: a picture that the provider refuses, and thinking that another model has sealed.
- A cut that would free less than about a seventh of the room isn't made, as the next one would soon follow. The chat says so, as below.

What has to hold in both ways, as each of these once went wrong:

- The user's first task and every later wish outlive any number of summaries. They are carried on as they were typed (4,000
  characters of each, 16,000 of all, or a quarter of the room beside the beginning where that is less), never summed up again.
- The newest step stays, as the model may not have read its results yet.
- What takes the place of the older part begins with the day and the time. A server that knows a chat by its first words would else go on with the longer one.
- When too little is old enough to be put away, the chat says so, once, and the work goes on.
- What is put away ends before a call or after its result, never between them.
- A chat with one message and a long row of steps gets shorter too, and so does that of a sub session.
- After it, the size is counted anew. The server's count of the request before says nothing any more.
- When it changes nothing, it isn't tried again at each step.

**A long chat stays quick** because nothing that happens often looks at all of it. A page gets each change alone, never the chat
again. A row that says the same as before is the same object and isn't drawn again. Only the rows near the window exist in the page.

## When something fails

- **No connection**: five more tries. **The server is busy**: twenty. In between it waits longer each time, or as long as the server
  says. The chat shows what it waits for, and Stop ends it.
- **The server loads its model**: Arbor asks every two seconds for as long as that takes, be it minutes. Stop ends the waiting.
- **A picture or another file is refused**, or all of them together are too large: the model goes on without it, with a line in its place, and
  the chat says so. The page keeps it. When the server doesn't say which one it means, Arbor leaves out one after the other, eight at
  most, until the request passes. When none does, first all new ones are left out, then all.
  Refused even so, it wasn't about the files: the turn ends with the server's words, and the next request has them all again.
- **The chat is too long** for the server, whatever its list said: it is made shorter, and the same request goes out again.
- **An answer is cut off** at its longest: the model goes on where it stopped, five times at most.
- **Anything else** (a wrong key, no credit, another refusal) ends the turn with the server's own words.

What was written until a break stays in the chat. When the provider's server or settings were the reason (it can't be reached, is busy,
the key is wrong, there is no credit), the note of the failure keeps which provider was asked last.

**Try again** goes on with a turn that failed, from where the chat stands and without a new message: after the server was started, or
with another model. When the provider was the reason, a button beside it opens its settings. It can be done as long as the session is shown as failed, also after Arbor was closed, and in one window only.

- The model, the thinking and the mode are those that are chosen now. The model hears of another mode or day, and that its answer was cut
  off if it was. It doesn't hear that a request failed.
- Nothing runs again: the results that are there stay, and a call that was cut off has one that says so.
- What waits goes in as in any turn. A hook looks at each message once, so not again at one that is in the chat.
- Words from elsewhere still count as that ([sessions.md](sessions.md)).
- The message keeps its copy of the files. A restore to it also takes back what the session did after *Try again*.
- When the model has nothing to answer, as a hook stopped the only message, Arbor says so.

A new message goes on in the same way, with its own words added. Making the chat shorter changes nothing about a failure: it can still
be tried again.

## On the disk

A chat is one file of lines that only grows, `log.jsonl`. So a crash costs a line at most, a long chat is never written again, and
what was sent once is sent the same way after a restart. It is read from its end: a page gets the last 200 items and more as one
scrolls up. No chat stays in memory between turns.

Files that several programs change are read again and written whole under a lock. How: `engine/disk.ts`.

## Numbers

Each request is counted, also one that was stopped or broke, as far as the server told its numbers: what was read, how much of it came from the server's cache, what was written, both speeds, the price where
it is known. A session shows its own, the page *Use of models* the sums by day and model.
