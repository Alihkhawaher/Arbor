---
name: arbor-connectors
description: How to use and grow Arbor's connectors (connectors_find, connectors_guide, connectors_describe, connectors_read, connectors_act, connectors_status, connectors_test). Read it when a task needs an outside service, API, account, device or repeatable calculation, before writing a script for one, and when a task needs something no connector does yet - then you build it.
---

# Arbor's connectors

Connectors are small actions kept in folders: an API, a service, a device, a calculation you need again. You reach
all of them through seven tools, however many there are, and you add to them yourself. A connector you write or
change is usable in your very next call. They live in Arbor's connectors folder, never in the project: every task uses
the same ones.

## Using one

1. `connectors_find` with a few words of what you need (no words: every connector).
2. `connectors_guide` of the connector before its first write: its rules, what each action does, what to check. Without
   it, the first `connectors_act` gives you the guide and doesn't run.
3. `connectors_describe` for an action's guide and arguments.
4. `connectors_read` for an action that only looks; `connectors_act` for one that changes something. A destructive
   action (delete, cancel, revoke) asks the user first; if they say no, tell them nothing was done.

5. An action with a guard is blocked, or runs only after the steps the guard names or when its check passes. Do those
   steps and read what they give back. Never get around a guard with a command, a script or an edit: tell the user its reason, only they lift it.

`connectors_status` shows every connector, its guards, and why one fails to load.

## When no connector does it: build it, in the same turn

1. Reuse first: look with `connectors_find`, read the closest connector's guide.
2. `connectors_guide` with name `build`: the spec (S1 to S8), the format, the `ctx` an action gets, and your connectors folder.
3. Extend the connector that fits (one more action in its `actions.mjs`) rather than making a new one; a new
   connector is for a new service or subject. Prefer a connector action to a one-off script: it stays, it is tested,
   the next session finds it.
4. Write the action with your normal file tools, with its kind (`read`, `write`, `destructive`), a clear description,
   a JSON schema and its `guide` for the AI that calls it (when, returns, watch, example); a test in
   `tests/<name>.test.mjs`; what the connector is about in its `GUIDE.md`.
5. Ask yourself what it could break when it is called wrongly. If that is harm, give it a `guard` with your reason: held
   until the steps that make it safe are done (look, back up, dry run), a function that checks what must be true
   first, or blocked when nothing makes it safe. Every
   destructive action needs one. This protects the user, and only a connector can do it: so put a dangerous step in a
   connector, not in a command.
6. `connectors_test` it until the tests pass and the spec is met, then call it with `connectors_read` or `connectors_act`, and finish the user's task.

## Rules

- What you learn about a service goes in the connector, where the next session gets it by itself: an action's
  `guide.watch`, the connector's `rules` or its `GUIDE.md`. A rule of the user's for every connector goes in `RULES.md` in
  the connectors folder (`connectors_guide` with name `rules`). Not in a memory, a rules file or only the chat.
- Secrets (API keys, tokens) come from `ctx.secrets.get(name, prompt)`: the user types them in a password box and
  they stay in Arbor's vault, encrypted, each use logged. `vault_list` shows the names already there (`weather/api_key`
  is shared by every connector; a plain name is the connector's own); `vault_ask` asks the user to add one. Never ask
  the user to paste a secret into the chat, never write one in a file, never return or log one.
- Say `read` only for an action that changes nothing. Anything unclear is `write`.
- Tests use made-up data: a local server or a fake `fetch`, never a real account.
- A bundled connector is read-only; copy its folder into your connectors folder under the same name to change it.
