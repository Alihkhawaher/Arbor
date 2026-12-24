# Open

What is settled but not built, what is known and left as it is, and what the owner still has to say. Whoever builds one of these
takes it out here and writes it into its page.

## To build

- **Leaving a busy page in the browser beside the chat**: when a page takes its frames away and makes new ones all the time, as some
  do with their ads, going to another page took 10 to 39 seconds, now and then more than the 30 that it may take (a made-up page, three
  new frames every 20 ms). First to find out: whether Arbor or the browser itself is slow there.
- **"This PC"**: a quick look at each start, quiet when all is well, and a page for it. After the tasks that come along have proved
  themselves.
- **The vault in the browser**: Arbor fills in a sign-in or a card on a site itself, without the model seeing it, and each secret has a
  switch "Ask me each time", which only the user can change.
- **The user's own Claude or ChatGPT plan** as one more provider, never the default. For Claude through the Claude Code that the user has
  installed and signed in to; Arbor offers no sign-in for it and reads no token.
- **More commands that only read** pass without a question: `du -sh *`, `echo $PATH`, `git diff --name-only | Split-Path -Leaf`.

## Before a release

- The package has the license of this branch and the NOTICE in it, not the older one of two parts.
- It was tried on Node 22.13, the oldest that will do, and on macOS and Linux. So far all tests ran on Windows.
- The owner has said yes to the tag and the release.
- With the release, the note above "VS Code" in the README's "Install" goes: it says that version 5 has none yet.

## To try in a real VS Code

- Everything in [programs.md](programs.md) once by hand, with a small local model and with a large one, on Windows, Linux and macOS.

## Known and left

- Guards of connectors and the look at commands are against mistakes. What gets past them stands in [asking.md](asking.md), "What
  isn't covered".
- A page holds as many items of a chat as were scrolled to; the older ones come when they are wanted.
- In the browser, an entry of a menu that has a name of its own and a link in it: the press is refused with "Something lies over it", or goes
  beside the link. The link itself can be pressed by its number.
- Leaving a page that builds its frames anew all the time can take more than ten seconds.

## For the owner

- Whether the browser beside the chat leaves out ads. The lists of others have licenses of their own.
- Whether commands run in Git Bash on Windows where it is there, instead of PowerShell. Today it is a setting, and PowerShell
  without it.
- Whether a connector asks before it reads one of the user's shared secrets for the first time, and again when its code has changed.
  Today it gets it.
