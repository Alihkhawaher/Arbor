# For agents that work on Arbor

Read first: [docs/README.md](docs/README.md), what Arbor is and the rules of its code, then the page there about the part you change;
[src/README.md](src/README.md), how to build, test and find your way. `CLAUDE.md` has the owner's rules.

- **`src/api` is the contract.** Read the file that concerns you before you write; parts know nothing else of each other. A change in
  it touches everybody: do it by itself, with its test.
- **No packages**, and no line too many. Every part has a number of lines that `bun run check` holds it to.
- **While you work, run only what you touch:** `bun run test engine/loop`, `bun run check`. Before you commit, all of it.
- **Tests stay on this computer:** no network but a server of the test's own, no real home folder, no window. `src/testing` has made-up
  models, programs, terminals and folders. To try Arbor by hand: `source arbor/test-home.sh` first.
- **The whole program**, as a user has it: `arbor/whole/README.md`.
- **A change in behaviour changes its page in `docs/`**, in the same commit. The pages say how it is, not how it was.
- Files end their lines with LF alone. The repository is public: nothing personal in it.
