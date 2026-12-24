# Arbor's code

What Arbor is, how each part behaves and by which rules it is written: [`../docs/README.md`](../docs/README.md).

## Build and test

Once: `bash arbor/setup-toolchain.sh` at the root, then `bun install` in `src`. In every shell, from the root:

```sh
source arbor/env.sh && cd src
bun run check          # the rules a program can see, then all types, and says how long each part is
bun run test           # everything; `bun run test engine` one folder, `bun run test engine/loop` one file. A busy computer has 20 s for each
bun run build          # dist/extension.cjs, dist/page.js, dist/arbor.mjs
```

Tests run in `src`, where `bunfig.toml` gives them a made-up home. The commit hook looks for secrets, always, and runs `check` when a
file of `src` is in the commit. A new work tree has its own packages: `bun install` again (3 seconds).

## Where things are

| Folder | What | Begins with |
|---|---|---|
| `api` | The contract. The parts know nothing else of each other | types, `applyChange`, `serve` and `connect` |
| `net`, `models` | HTTP and streams, and which paths lead to another computer; the model providers | `models` |
| `engine` | The loop, sessions, projects, settings | `openEngine` |
| `tools`, `connect`, `extras` | What a model can use, and the screens' side of it | `openTools`, `openConnect`, `openExtras` |
| `view` | Draws: components with hooks. JSX is typed in `jsx.ts` | `createRoot`, `useState`, ... |
| `markdown` | Markdown, read and written out as HTML and as text, for `engine` and `page` | `parse`, `htmlOf`, `textOf` |
| `page` | Every screen, for VS Code and the browser | `show`; `start.ts` finds the program behind it |
| `program` | Puts the parts together, the same for both below | `openArbor` |
| `vscode`, `cli` | Run the program: in VS Code, in a terminal | `activate`; `arbor` |
| `testing` | Made-up models, engine, program, terminal and temp folders | `madeUpModels`, `madeUpHost`, `madeUpSecrets`, `madeUpContext`, `madeUpProgram`, `madeUpLibrary`, `MadeUpScreen`, `tempFolder` |

A part takes from another only through `api`. Besides: all but `api`, `view`, `page` and `markdown` may use `net`, `engine` and `page` use `markdown`, `page` uses `view`, `program`
takes each part's `index.ts`, and `vscode` and `cli` take `program`'s. `check` holds everybody to it, and to each part's number of lines.

## How it fits together

`vscode` and `cli` call `openArbor`. It opens the parts (`openConnect` first, for the vault; then tools and extras; `openEngine` gets them all) and
makes a `Program` of what they give. Without the vault or the engine nothing opens; any other part that fails is named in `problems`, and its calls
fail with the reason. Closing goes the other way: the engine with its turns and sources, the vault last. The vault's key is only asked for at its
first use, so a system that refuses it then says so there, and is asked again the next time.

`serve` lets a page have it over any connection, `connect` is its other end, so a page calls
`program.backend.send(...)` as if it were beside it. A chat comes by `backend.open`, then follows the events with `applyChange`; when that says
`false`, the page opens the chat again.

`openConnect({ data, openLink, old? })` finds or makes the vault's key itself, in the system's own store, as the extension and the command line
share the data folder; `old` is the extension's, to take an earlier vault over once.

What a part brings along besides its code (`src/<part>/files/`, e.g. scripts and guides) is copied to `dist/files/<part>/` as it is. A part doesn't
look for it: whoever opens the part gives it the path of its folder as `files`, `join(import.meta.dirname, "files", "<part>")` from `arbor.mjs`,
`join(context.extensionPath, "dist", "files", "<part>")` from the extension, and `src/<part>/files` in a test.

## Ways of writing

Tabs, 132 columns, LF. Comments say what the code can't. No packages: `typescript` and two packages of types are for developing only. Types of
Bun's test runner that are missing go into `testing/bun-test.d.ts`.

To see the command line without the other parts: `bun testing/cli.ts`, with the same words after it as `arbor`. Its sessions are made up, and after
`bun run build` its `web` has the page.
