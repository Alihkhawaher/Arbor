Arbor is a fork of [Cline](https://github.com/cline/cline) 4.1.30 (Apache 2.0). This is its first release.

## Install

Download `arbor-4.1.30-1.vsix` below, then in VS Code: *Extensions* → `...` → *Install from VSIX...*, or

```
code --install-extension arbor-4.1.30-1.vsix
```

Arbor's id is `alihkhawaher.arbor`; its commands and views are `arbor.*`, so it never clashes with Cline's. Both use
`~/.cline/data` and the same Hub, so run one of them at a time.

## What Arbor adds to Cline 4.1.30

- **A tab per session**, and a full-height **Sessions** list: what waits for you, what works, then by date. Jump
  between sessions with the keys; a session goes on working when its tab is closed.
- **New sub task**: right-click a task in the Sessions list. The sub task works in the same folder, is listed under its
  parent, and reports its result back to it.
- **Choose a session's working folder** above the message box: this window's folders, recent ones, or any folder.
  A folder not yet trusted is asked about first; its rules, skills and hooks are used.
- **Reply to a selection**: select text in the chat and reply to just that.
- **Click a file named in the chat** to open it, in any form: relative, absolute, with a line number.
- **Settings in their own tab.** OpenAI Compatible: a button that loads the server's model list again.
- **Photos, videos and sound**: the model reads them, within the limits the model's server reports; a server that
  takes videos gets the video itself.
- **Checkpoints heal**: files git can't take are left out and named, instead of checkpoints failing without a word.
- Fixes for a VS Code hang after install, and faster start-up.

The full list and how each works: [`fork/PLAN.md`](https://github.com/Alihkhawaher/Arbor/blob/arbor-v4.1.30-1/fork/PLAN.md).

SHA-256 of `arbor-4.1.30-1.vsix`: `35f971c09148ff93c4e15eb0e1f126634a7a9e15186e37622717bc9bdac5f177`
