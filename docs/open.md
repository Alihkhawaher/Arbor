# Open

What is settled but not built, what is known and left as it is, and what the owner still has to say. Whoever builds one of these
takes it out here and writes it into its page.

## To build

- **"This PC"**: a quick look at each start, quiet when all is well, and a page for it. After the tasks that come along have proved
  themselves.
- **More of the vault in the browser**: Arbor fills in a card and a one-time code itself, too, without the model seeing it, and each
  secret has a switch "Ask me each time", which only the user can change. A form for a new password gets one from the vault.
- **The user's own Claude or ChatGPT plan** as one more provider, never the default. For Claude through the Claude Code that the user has
  installed and signed in to; Arbor offers no sign-in for it and reads no token.
- **A shield in the bar of the browser's page**: how many requests for ads the page went without, whose they were, and a press that lets
  ads in for this site or leaves them out again, then loads the page anew. Until then it is in the settings. It needs:
  - of the contract (`src/api/program.ts`): in `BrowserPage` a field `ads: { count; names; shown } | null`. `shown`: the user lets them in
    here. Null: nothing is ever left out here, as on the user's own pages, or the switch is off. The press needs no call of
    its own: it changes the setting "Sites with ads" and calls `go(id, "reload")`.
  - of the page (`src/page/pages/browser.tsx`): the shield with its number, what it says when pressed, and that it fits in a narrow bar.
  - of `src/extras`: a count for each page that begins anew when the page goes on, told with `changed` but not for every single request.
  - It stays the user's: no tool of the model's presses it. The message to the model then names the shield instead of the settings.
- **More commands that only read** pass without a question: `du -sh *`, `echo $PATH`, `git diff --name-only | Split-Path -Leaf`.

## Before a release

- The package has the license of this branch and the NOTICE in it, not the older one of two parts.
- It was tried on Node 22.13, the oldest that will do, and on macOS and Linux. So far all tests ran on Windows.
- The owner has said yes to the tag and the release.
- With the release, the note above "VS Code" in the README's "Install" goes: it says that version 5 has none yet.

## To try in a real VS Code

- Everything in [programs.md](programs.md) once by hand, with a small local model and with a large one, on Windows, Linux and macOS.

## Known and left

- A page that makes some hundred frames of other sites each second keeps the installed browser itself so busy that leaving it takes long,
  now and then more than the 30 seconds that it may take. Up to about 75 a second it takes less than half a second, on
  a PC that has much else to do now and then many more.
- Guards of connectors and the look at commands are against mistakes. What gets past them stands in [asking.md](asking.md), "What
  isn't covered".
- A page holds as many items of a chat as were scrolled to; the older ones come when they are wanted.
- In the browser, an entry of a menu that has a name of its own and a link in it: the press is refused with "Something lies over it", or goes
  beside the link. The link itself can be pressed by its number.

## For the owner

- Whether commands run in Git Bash on Windows where it is there, instead of PowerShell. Today it is a setting, and PowerShell
  without it.
- Whether a connector asks before it reads one of the user's shared secrets for the first time, and again when its code has changed.
  Today it gets it.
