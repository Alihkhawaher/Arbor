# Compaction review, 2026-12-21

A read-only review of context compaction (engine, VS Code, CLI), made with a Fable agent. Nothing was changed by it.
Five findings were checked by running the engine's own functions on made-up messages (cases A–E, to become tests in
`compaction.fork.test.ts`); the rest is from reading the code. Fixes are proposed, not made yet.

Paths: `ctx/` = `sdk/packages/core/src/extensions/context/`, `rt` = `sdk/packages/agents/src/agent-runtime.ts`.

## Confirmed problems, most severe first

1. **Basic compaction throws away an agentic summary, or does nothing (cases A, B).** A summary message is neither a
   typed turn (`ctx/compaction-shared.ts:315-321`) nor frozen (`ctx/basic-compaction.ts:404-409, 502-511`), so basic
   never keeps it. Basic runs after an agentic summary on overflow recovery (`ctx/compaction.ts:636-638`), a summariser
   error (`:645-660`), output-limit recovery (`rt:1533`), or a switch of strategy.
   - Summary then a later typed message: only the last prompt and a tool-activity notice are left; the row says
     "completed".
   - One prompt then a long tool loop (the usual shape): basic returns nothing (`basic-compaction.ts:485-487`), the
     unchanged projection goes back (`compaction.ts:899-906`), the "did it shrink" check compares against the full
     transcript and passes (`rt:2314-2317`), and the task ends with "still exceeds… after compacting" (`rt:1416-1423`).
   - Fix: keep `compaction_summary` messages in basic; with no typed turn, keep the summary and the newest tail.
     Compare against the previous projection.
2. **Subagents and teammates have no compaction.** `buildDelegatedAgentConfig` passes no `prepareTurn`
   (`core/src/extensions/tools/team/delegated-agent.ts:129-146`), nor `multi-agent.ts:262-274`. On overflow they fail
   (`rt:1395-1399`). Both are on by default in the fork. Fix: give them `createContextCompactionPrepareTurn` with state
   in memory.
3. **Agentic compaction does not keep the original task (case D).** With one typed prompt the cut ignores it
   (`compaction-shared.ts:406-410`); the result is `[summary, tail]` (`ctx/agentic-compaction.ts:227-235`). The task
   survives as a one-sentence goal (`compaction-shared.ts:714-717`); tool results reach the summariser cut to 2,000
   characters (`:35, 150`); images become `[image]`. Later compactions summarise the summary
   (`agentic-compaction.ts:75-80`), so requirements drift. Fix: carry every typed user message verbatim (capped) in the
   summary message, and a "User requirements, verbatim" section in the summariser's prompt.
4. **Messages typed mid-turn are dropped by basic compaction (case C).** They have `userRunSpan: 0` (`rt:2349-2351`,
   from the fork's send-soon, `core/src/runtime/turn-queue/pending-prompt-service.ts:196-202`), so they are not typed
   turns, and go without a trace. Fix: mark them and keep them as typed.
5. **Real token count (`realTokens`) has two errors.**
   - (Case E) The remembered estimate is of the request before compaction (`compaction.ts:396-399`), while the server
     counted the compacted one; the ratio still passes 0.4–1.3, the window is inflated, and a request at 105% of the
     window was not compacted. Fix: after compacting, remember the compacted request's estimate.
   - `inputTokens` already includes cached tokens (`llms/src/providers/vendors/types.ts:69`, `ai-sdk.ts:1103`), yet
     input + cached is tried first (`compaction.ts:128-137`, `rt:2013-2017`), so compaction can come early. Fix: try
     `inputTokens` alone first.
6. **A declined agentic compaction has no fallback.** Only a thrown error falls back to basic
   (`compaction.ts:643-661`); an empty summary or a failed budget returns nothing (`agentic-compaction.ts:128-160,
   203-220`): "Compaction skipped", then the same paid attempt every turn until the server refuses. A truncated summary
   is accepted (`ctx/summary-generation.ts:36-44`, `agentic-compaction.ts:202`). Fix: fall back to basic (after fix 1);
   reject incomplete summaries.
7. **The CLI ignores the fork's compaction settings.** Only VS Code reads them (`apps/vscode/src/sdk/cline-session-factory.ts:1172-1180`,
   `sdk-compaction.ts:81-85`); the CLI passes only `{enabled, strategy}` (`apps/cli/src/utils/compaction-mode.ts:33-43`).
   No threshold, target, `realTokens` or fallback window there; a model with no known window never compacts
   (`compaction.ts:386-392`). Fix: merge the fork settings in core (`core/src/runtime/host/local-runtime-host.ts:857`).
8. **Cost.** The summariser call has its own system prompt and a re-serialised chat (`agentic-compaction.ts:189-194`):
   no cache hit, near a full window at full price each time. Manual Compact summarises the whole saved transcript again
   (`apps/vscode/src/sdk/sdk-compaction-coordinator.ts:213`, `apps/cli/src/runtime/interactive/compaction.ts:97-99`).
   `targetRatio` barely matters for agentic: it keeps `min(preserveRecentTokens = 20k, target)`
   (`compaction.ts:218-221`). Fix: summarise by sending the cached conversation plus one closing instruction; scale
   `preserveRecentTokens` with the window.
9. **What the user sees.** "Compaction skipped" gives no reason (`webview-ui/src/components/chat/CompactionRow.tsx:42`);
   overflow-recovery notices show as raw slugs such as `overflow-recovery-compacted`
   (`apps/vscode/src/sdk/message-translator.ts:1256, 1934-1941`); a fallback to basic looks like a normal "completed";
   a saved state that no longer matches is dropped silently and the full history is sent (`compaction.ts:870-873, 908`);
   one overflow recovery per run (`rt:609, 1435`).
10. **Settings are not bounded.** `thresholdRatio: 90` instead of `0.9` means it never compacts
    (`compaction.ts:346-347`; `shared/src/storage/fork-settings.ts:95`). Clamp to 0.1–0.98.

## Not confirmed

- Local servers: an overflow is recognised only from 400/413/422 and a wording match
  (`llms/src/providers/error-classification.ts:17-36, 180-191`); a 500, other wording, or silent truncation gets no
  recovery.
- The state's hash covers `metadata`, `metrics` and `modelInfo` (`core/src/session/models/session-compaction.ts:92-104`):
  a later change to an old message invalidates it, with the silent result in item 9.
- `keepCompacted`: the order looks right (`SdkController.ts:2382-2384, 2480-2504`); not probed.

## Solid

- The trigger is checked before every request, system prompt and tools counted (`compaction.ts:362-366, 446`), per
  model window with a 10% margin (`compaction-shared.ts:65-84`).
- Cuts never split a tool call from its result (`compaction-shared.ts:378-414`; `basic-compaction.ts:538-543`); the
  latest typed prompt always stays.
- A context-length error compacts and retries, with clear messages (`rt:1381-1426`), apart from item 1.
- The saved transcript is never rewritten; the compacted copy is beside it, survives a restart and stays byte-identical
  between compactions, so the cache holds (`session-compaction.ts:168-198`).
- Manual Compact is refused while a turn runs and queued with follow-ups (`sdk-compaction-coordinator.ts:83-110`).
