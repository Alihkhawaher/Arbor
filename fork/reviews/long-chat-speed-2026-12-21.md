# A long chat slows down: measured and fixed, 2026-12-21

Arbor slowed down a lot during long tasks. Measured first, then fixed, then measured again. Everything ran on made-up
data: a made-up chat for the bench, a made-up model and project for the real VS Code runs. No real chat was read.

## How it was measured

- **Bench** (`apps/vscode/webview-ui/src/components/chat/chat-view/fork-long-chat.bench.test.ts`, skipped unless
  `ARBOR_BENCH=1`). It builds a made-up chat with `apps/vscode/src/shared/fork-long-chat-fixture.ts`: per step an API
  request, reasoning, markdown text, a file read of 120 lines, a diff, a command and its output, a checkpoint. It times
  the extension's work for one state post, the page's work to take it in, and ChatView's grouping, at 521, 2,081 and
  5,001 messages. Run with `ARBOR_BENCH=1 bunx vitest run src/components/chat/chat-view/fork-long-chat.bench.test.ts`
  in `apps/vscode/webview-ui`.
- **End to end** in a real VS Code with its own `--user-data-dir`, `--extensions-dir` and Cline data, never the
  owner's: a made-up OpenAI-compatible model on this computer drives a task of 550 steps (a file read each step, a
  command every 4th), some 2,300 chat messages, then streams an answer of 300 pieces, 25 ms apart. A probe in the chat
  page counts state posts and their bytes, streamed pieces, long tasks (over 50 ms) and slow frames (over 50 ms).
  A second script reopens that session from the Sessions list and times opening it, scrolling up and jumping to the
  top. The scripts: `fork/long-chat/long-chat.mjs` and `fork/long-chat/reopen.mjs` (profiles and logs go to
  `.tools/long-chat/`, which git ignores).
- Before = the `fork` branch as it was; after = this branch.

## What was slow

1. **Every state post carried the whole chat.** `postStateToWebview` sends the whole state, `clineMessages`
   included, on every change: each streamed piece of a tool call, each new message, every 50 ms or so while the model
   works. At 2,000 messages that is 6 MiB a post, 14.6 ms to stringify in the extension and 14.3 ms to parse in the
   page; at 550 steps the end-to-end run posted 1.4 MiB a post, 216 MiB in 50 steps.
2. **The page merged a post one message at a time, copying the chat for each.** `applyStateSnapshot` called
   `applyMessage` per message, and each call copied the whole array and searched it: quadratic. 454 ms per post at
   2,000 messages, 3.2 s at 5,000. This was the freeze: at 450 steps the page spent 57 s of every 63 s in long tasks.
3. **Every row was drawn again for each streamed piece.** `ChatRow` is memoised with a deep compare, but every row got
   new handler functions, the typed text and the newest message on each render, and every row read
   `useExtensionState()`, whose value is new on every post.
4. **ChatView's grouping was quadratic in places.** `combineApiRequests` and `combineCommandSequences` searched the
   rest of the chat for each request (`find` in a loop), and the tool-group pass parsed each tool's JSON again on
   every render. 12.4 ms per render at 2,000 messages, 41 ms at 5,000.
5. **Scrolled up, the list drew every row below the screen.** `MessagesArea` gives Virtuoso
   `increaseViewportBy.bottom = Number.MAX_SAFE_INTEGER` (so the last row is always drawn). Away from the bottom, or
   in the moment after a jump from the bottom to the top, that is every row below: 687 rows, 11 s of long tasks.

## What changed

- **State posts carry only what changed** (`apps/vscode/src/shared/fork-message-delta.ts`, used by
  `subscribeToState.ts`). Each page's stream has a tracker of what it was last sent (each message's object and `seq`).
  The first post to a page, and any after the chat was replaced (a new epoch, a shorter chat, or a changed message
  order), carries the whole chat. Every other carries `clineMessagesDelta`: the messages added or changed since, and how
  many the chat holds. The page merges them (`webview-ui/src/context/fork-state-messages.ts`); if it then holds fewer
  than the total, it missed a post, asks for the whole state (`getLatestState`) and takes it in the extension's order.
  Messages streamed as partials still go their own way, as before.
- **The page merges a post in one pass** (`mergeMessages` in `messageReducer.ts`): one copy of the array and the map,
  an index by `ts`. Same result as one `applyMessage` per message (tested on random sessions).
- **Rows are not drawn again for each streamed piece.** Rows read `useRowState()` (`webview-ui/src/context/fork-row-state.tsx`):
  the state without the chat, whose value stays the same while only the chat changes, and whose functions keep one
  identity. The two parts of a row that need the chat read it themselves (`ForkChatRowParts.tsx`: the API request row's
  cost, and whether a user message can restore the workspace). `MessageRenderer` gives each row handlers of one
  identity, and the typed text and the newest message only to the rows that use them.
- **Grouping is linear**: a map by `ts` in `combineApiRequests` and `combineCommandSequences`, the next finished
  request found once from the end, and a tool's "low stakes" answer cached per message object (`isLowStakesTool`).
  Checked against Cline's own versions on 300 random chats (`combine-speed.fork.test.ts`).
- **The list's overscan below the screen is bounded**: 12,000 px at the bottom, 4,000 px elsewhere
  (`MessagesArea.tsx`).

## Numbers

### Bench (time per state post or render)

| | 521 msgs before | after | 2,081 before | after | 5,001 before | after |
|---|---|---|---|---|---|---|
| Extension: build a post | 3.5 ms | 0.12 ms | 14.6 ms | 0.29 ms | 35.9 ms | 0.61 ms |
| Bytes of a post | 1,546 KiB | 13 KiB | 6,144 KiB | 13 KiB | 14,753 KiB | 13 KiB |
| Page: take in a post (parse and merge) | 31.6 ms | 0.12 ms | 454.5 ms | 0.25 ms | 3,162 ms | 0.56 ms |
| Page: take in a whole-chat post (first post, resync) | 31.6 ms | 3.7 ms | 454.5 ms | 14.9 ms | 3,162 ms | 35.6 ms |
| Page: merge one streamed piece | 0.06 ms | 0.05 ms | 0.36 ms | 0.19 ms | 0.73 ms | 0.58 ms |
| Page: ChatView's combine, filter and group | 2.5 ms | 0.5 ms | 12.4 ms | 1.4 ms | 41.3 ms | 4.6 ms |

"Build a post" after is a post with one changed message; the whole-chat post (first post to a page) still costs the
stringify of before.

### End to end: a task of 550 steps (some 2,300 messages)

Before = `fork`; after = this branch's build (the last change, the row callbacks' stable identity, came after this
run and was checked by the short run below).

| Steps | Step time before / after | Bytes a state post before / after | Page's long tasks before / after |
|---|---|---|---|
| 0–50 | 1,057 / 1,029 ms | 77 / 5 KiB | 0.2 / 0.1 s |
| 100–150 | 1,578 / 1,181 ms | 370 / 5 KiB | 3.2 / 0 s |
| 200–250 | 1,348 / 1,404 ms | 662 / 5 KiB | 14.2 / 0 s |
| 300–350 | 1,238 / 1,308 ms | 953 / 5 KiB | 30.6 / 0 s |
| 400–450 | 1,171 / 1,322 ms | 1,244 / 5 KiB | 45.9 / 0 s |
| 450–500 | 1,259 / 1,276 ms | 1,388 / 5 KiB | 57.3 / 0 s |

The step time is the model's round trip and the tools, nearly all in the extension; it did not grow much before
either. What grew was the page: by step 450 it was busy 57 s of every 63, so the chat froze. After, it has no long
tasks at any length. (Before's steps are 101–151 and so on; the log's windows fell one step apart.)

The final answer, 300 streamed pieces over 9.4 s, at the end of that task:

| | Before | After |
|---|---|---|
| Frames drawn | 6 | 616 |
| Worst frame | 8.5 s | 18 ms |
| Long tasks | 15.0 s | 0 |
| State posts | 24 (37.5 MiB) | 111 (0.7 MiB) |
| Streamed pieces taken in | 100 of 300 | 298 of 300 |
| Jump from the bottom to the top, then | 38.3 s of long tasks, worst frame 21.7 s | 1.2 s, worst frame 0.6 s |

### End to end: reopening that session from the Sessions list

| | Before | After |
|---|---|---|
| Click to the last words on screen | 3.7 s | 3.1 s |
| Distance from the bottom once open | not read | 0 px |
| Jump from the bottom to the top | 11.7 s of long tasks, worst frame 10.7 s, 687 rows drawn | 1.1 s, worst frame 0.4 s, 23 rows |
| Back to the bottom | | 0 px from the bottom |
| 40 wheel turns up | 1.9 s of long tasks, worst frame 0.14 s, 88 rows drawn | 1.8 s, worst frame 0.16 s, 27 rows |
| Jump to the top from part way up | 9.9 s of long tasks, worst frame 9.0 s, 687 rows | 0.3 s, worst frame 0.3 s, 16 rows |

Scrolling up by hand costs about the same: each row coming into view is drawn once (markdown, code blocks), some
70 ms a wheel turn here. The time to open was not split between the extension (reading the session) and the page;
the bench puts the page's part of the first post at some 30 ms.

A short run (30 steps, then the 300-piece answer) on the build with every change: the answer drew 615 frames, worst
36 ms, no long tasks, and the view ended it 0 px from the bottom (it followed the stream with the bounded overscan).

## Tests

- New: `src/sdk/fork-message-delta.test.ts` (7: what a post carries, a new epoch, a shorter chat, a reordered chat,
  a changed `seq`, a reset after a failed stringify); `src/shared/combine-speed.fork.test.ts` (bun, against Cline's
  own versions); in the webview `context/fork-state-messages.test.ts` (8: posts of only what changed give the same
  chat as whole posts on 20 random sessions of 300 steps; a missed post is found and the whole state puts the order
  back; a stale post is dropped; unchanged messages keep their objects; `mergeMessages` equals `applyMessage` one by
  one), `context/fork-row-state.test.tsx` (3), and `chat-view/components/messages/fork-row-renders.test.tsx`: with
  a new state, new callbacks and new handlers on each render, as ChatView gives them, a streamed piece and typed text
  draw only the last row again. It fails if the typed text goes to every row.
- Extension vitest: 1,681 tests (1,674 before plus 7 new); all pass but `model-catalog/catalog.test.ts`, whose
  import timed out (60 s) in two of four runs, once with both suites running at once and once alone; it passed
  31 of 31 on the next run. Its own comment calls that import slow; this change does not touch it.
- Webview vitest: 727 pass, 3 skipped (715 before plus 12 new).
- Extension bun tests (`bun run test:unit` in `apps/vscode`): 1,251 pass, 1 fails: `shell.test.ts` "expands and
  selects the first configured profile path", a Windows environment case in shell detection. `shell.test.ts` and
  `utils/shell.ts` are the same as on `fork` (empty diff); no bun run on `fork` itself was made to compare.
- `bunx tsc --noEmit` in `apps/vscode` and `bunx tsc --noEmit -p tsconfig.app.json` in the webview: clean.
- `bash fork/build.sh`: builds the `.vsix` (type check and lint included).

## Not done, and not verified

- **A window of the newest messages, older ones fetched on scroll, was not built.** After the changes above nothing
  in a streamed update grows with the chat's length except ChatView's grouping (1.4 ms at 2,000 messages, 4.6 ms at
  5,000), and the list draws a dozen rows. What still grows is the first post to a page (6 MiB at 2,000 messages, some
  30 ms to build and 15 ms to take in) and the page's memory. Reopening the 2,300-message session took 3.1 s against
  3.7 s before. A window would change the state protocol and everything in the page that reads the whole chat: the
  restore check of every user message, the sticky user message, the API request rows' cost, tool groups, edit and
  restore. That is a larger change for little measured gain now; it is the next step if chats of 10,000+ messages
  matter, or if opening one is found slow on the extension's side.
- **Some rows are still drawn again on each update of the chat**, because they read it: tool groups
  (`ToolGroupRenderer` gets the whole chat to find the current request's tools), API request rows (their cost) and
  user messages (whether the workspace can be restored from them, `ForkChatRowParts.tsx`). Only the dozen rows on
  screen are mounted, and the runs above show no long tasks from them.
- **Feature checks in the real VS Code** were limited to what the scripts do: a long task, the streamed answer,
  reopening from the Sessions list, scrolling and jumping, staying at the bottom. Tabs per session, reply to a
  selection, edit, checkpoint restore, options with typed text and subagent rows were covered by the existing and new
  unit tests only, not tried by hand. A message search in the chat and "jump to a message" were not found as features
  beyond the sticky user message.
- Slow frames with no long tasks in the chat page (worst 1.1 s in the final run, 2.7 s in an earlier one while tests
  ran beside it) were not traced. The before run had them too.
