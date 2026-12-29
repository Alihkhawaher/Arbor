# How Arbor looks

One look for VS Code (from 300 px on) and the browser. The values are in `look.css`; this page says when to use what.
See it: `bun src/testing/pictures.ts [part of a name]` draws every screen in every theme into `.tools/look/`: the real
page, with the made-up program of `src/testing/library.ts` behind it.

**The idea.** A turn is a trunk: a thin line with one mark for each step. An answer is plain text beside it, without a frame. A frame
is only for what you type in, what waits for you, and what floats. Colour means something or it isn't there.

| | |
|---|---|
| **Colours** | In VS Code the ground and the text are the theme's, in a browser our own, light and dark. Fills, lines and quiet text are mixed from the two. Ours are only three: **leaf** (goes on, chosen, a link), **amber** (waits for you), **red** (failed, deletes). Code has four more. Code within a line has its own ink on a ground of it (`--inline`), so that it is seen at first glance. |
| **Contrast** | All text has at least 4.5 : 1, in every theme: `look.ts` moves a colour that has less. A new text colour, or a new ground under text, goes into its table. |
| **High contrast** | Lines in place of tints. What is chosen or pointed at gets an outline. |
| **Keyboard** | What has it has a frame, and nothing in it covers the frame. In VS Code it has VS Code's own colour for it. |
| **Type** | `--head` for names, titles and numbers; `--read` for what is read; `--mono` for code, paths typed by hand, commands. 14/22 for messages, 13/18 for everything else, 12 for what stands beside. Titles 15 and 20. Bold (600) for what is chosen, a title, the main button. |
| **Room** | Steps of 2 up to 8, then 12, 16, 20, 24. A line is 28 high, a row of the side bar 30, a button and a field 32. The column that is read is 736 wide at most. Below 520 px (`.narrow-aware`, a container and not the window) the margins shrink and key hints go. |
| **Corners** | 6 for what is pressed or typed in, 8 for code and pictures, 10 for boxes and what floats, 12 for a dialog. |
| **Marks** | Dot: done. Turning ring: works. Full diamond: waits for you. Empty diamond: waits for others. Cross: failed. Green dot: done since you looked. The same in a session, the list and the settings, and never told by colour alone. |
| **Motion** | Only the ring turns; nothing slides or fades. It stands still for who asked for less motion. |
| **Bypass** | The one thing that is dark on light, or light on dark: its half of Auto \| Bypass, with a line round the message box. It has no colour, as amber is taken and nothing has failed. |
| **Icons** | 16 (14 in a line), drawn in lines, from `view/icons`. One without a word has a `label`: tip and screen reader in one. |
| **Copying a message** | A button, and an arrow for the other ways, 18 high in the gap under the message while the mouse or the keyboard is on it, so nothing moves. Under the last words of a turn it always stands. |
| **The way to the end** | A round arrow at the lower edge as soon as the end is out of sight. A dot in the accent: something new is there. With the mark and the words *Waiting for you* while a question is below. |
| **Quotations** | A line of 2 at the side where its text begins, the text quiet and one size smaller; the reply under it as any other text. The place one leads to lights up for three seconds. |
| **Files** | `FileIcon` by `kindOf(name)`, always beside the name. The one place where a colour only says what kind of thing it is. Code is a tile with its letters, a document a sheet with a folded corner, what is looked at or listened to a wide frame: a new kind needs a drawing of its own, not only a colour, as many see red and green alike. |
| **Side bar** | One thing that scrolls, without lines: only space parts the list from the projects. Good from 170 px on: under 190 the marks alone say what waits and works, so that the names keep the room. Small before the time stand how many sub sessions work inside, the sign of Bypass, and the provider's icon where there are several; under 190 the last two are only in the hint. In VS Code its ground is that of VS Code's side bar. |

## Words

- Simple and short: "Read 3 files", "Run this command?", "There is no such folder." No "please", no "successfully", no exclamation mark.
- What one works in is a "session", and one it starts a "sub session": never chat, task or conversation.
- A button says what happens: "Delete", not "OK". The way out is "Cancel" and changes nothing.
- An empty place says what will be there and has the one button that begins it. A failure says what happened and what to do.
- A line for several steps says in plain words what the rows know. First what goes on ("Running a command") and what went wrong ("One
  command failed, 2 more ran after it"), then what left this computer, then the rest in past tense, each thing where it happened last. "One" is a word, from two on it is
  a figure. Never whether it was any good, and never more than is known: "may have sent data to", "it ended without an error".
  It is one line high, always; what doesn't fit is cut at its end, and a tip has all of it (`tip` of a `Step`). The words are in `session/shows.tsx`.
- Numbers have their unit: `6 s`, `31.9 t/s`, `66k`.

## Direction

Each paragraph takes its own from its first strong letter; code, paths and the trunk always go left to right. A name in another script is
wrapped (`<bdi>`, or `dir="auto"`). A path loses its folders before its name.

## Parts

- **Keys.** A group (menu, tabs, segments, rows) is one stop for Tab; arrows, Home, End and letters go through it (`useArrows`). Esc closes
  the topmost thing only, and the keyboard goes back to where it was. It stops a turn or rejects a question only while the keyboard is in
  the message box, on the question or on the chat itself (`isEscOurs`).
- **What is typed** outlives a page that is loaded again (`kept.ts`), but for what a secret may be in: a password, an MCP server's command.
  A window with a form (`FormDialog`) asks before it throws away what was typed. A setting counts when its field is left, a long text also
  two seconds after the last key. Until it is saved it stays in the field, and kept. A message too long to be kept says so under it.
- **A menu of the right mouse button** has a button too, always in sight: the keyboard and a finger have no right button. But for
  a file's name (`data-file`): there may be ten in a line, and the menu key or a long press opens it there.
- **What floats** over the page (a menu, a choice, a tip) is never part of what is selected on it. Text fields in it, and windows, are as anywhere.
- **Go, plain, risky.** One `go` button on a screen. `risky` only for what cannot be taken back.
- **Switch or tick.** A switch acts at once; a tick is part of a form that is sent. Two to four short values: `Segments`; more: `Choice`.
- **A time** is typed into the browser's own field, which shows it as the system does; under it stands in words how Arbor reads it.
- **Tips** are for icons and keys, and for words that are cut: where the same words can be read in full, none comes. What one has to know stands on the page. A field or a grip that has the keyboard shows none: its Esc is for what it stands in.
- **A `Choice`** with `groups` shows each of them, with a word on one that has nothing; a big one opens in place. What can't be used any more is said at the choice (`wrong`).
- **An `Ask`** hears no key in the half second after the keys became its own, so that what was being typed doesn't answer it, and
  shows none while something is written in the message box. Enter allows nothing that is folded or out of sight: the first press opens and brings it, the button too.
  Where it warns (`warns`) Enter allows nothing, not on a button that says yes either, for once or for good: Ctrl+Enter does, or a press, by Space too, and the key stands on the button.
  All of what is asked for can be seen: letters that hide are shown by number (`honest`), long lines go on in the next one, and
  what is below is counted (`Long`).
- **`Tree`** has rows of one height and draws those in sight. With `chosen` it is a list as in any window with files: one press chooses, two open, Ctrl and Shift choose several.
- **`LongList`** wants a `key` for each row that stays the same, and rows that are equal when nothing changed. It follows its end until
  the reader scrolls up; nothing above moves what is being read. For a screen reader it is a list; what a session has come to is said
  once, in a few words, apart from it (`Told`); of a failure also why.
- **Try again** stands under the last failure of a chat for as long as its session is failed. A press shows at once that it goes on, a second one does nothing.
  Beside it is the way to the settings of the provider that was the reason (`NoteItem.provider`), while there is one.
- **What a strange hand wrote** and waits for a yes (`parts/waiting.tsx`) stands whole, with the reason above it and *Allow* and *Remove* below, so
  that one passes by all of it. Signs that nobody sees stand in it by their number (`seen` in `say.ts`).
- **What is too wide** (code, changes, output) fades out at its right edge until one has scrolled there; code has a button to wrap it.
- **`Sheet`** is a screen that is read from the top (vault, memory, use of models). `Sure` asks before what can't be taken back, `Some` shows the first of many.
- **`Bars`**: amounts in one colour, at most two parts of it, its numbers in a table under it and in the tip of each bar.
- **`Text`** never makes HTML of a message, and `view` can't. Links, files and pictures go through the functions given to it. Where a
  link's words look like an address and it leads elsewhere, or a name stands before its host, the real host stands beside it. Nothing
  on another computer (`\\host\share`) is looked for or loaded by itself, as Windows would sign the user in there: a tool's or a
  message's file from there is a name to press.

## The style sheet

Plain CSS, no classes per property. One rule to a line where it fits in 120 letters; related values together. Colours only by their names
from the top of the file, never by value. Left and right only for code and the trunk, else `inline-start` and `inline-end`.
