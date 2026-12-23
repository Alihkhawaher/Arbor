# The connector spec

A connector is a folder of small actions Arbor can run for you: an API, a service, a device, a calculation you
need again. You add them yourself, with your normal file tools, and Arbor picks a change up straight away: the
next `connectors_*` call already sees it. No list to edit, no restart.

**Your connectors folder:** `{{folder}}`

## When to build

When a task needs a capability no connector has:

1. Look first: `connectors_find` with a few words, then `connectors_guide` of the closest connector. Reuse what is
   there.
2. Extend the connector that fits (add an action to its `actions.mjs`) before you make a new one. Make a new
   connector only for a new service or subject.
3. Prefer a connector action over a one-off script: it stays, it is tested, the next session finds it.
4. Do it in the same turn: write the action with its guide and its test, run `connectors_test`, then call the action.

## The spec

What a connector must have. `connectors_test` checks it and names what is missing by these numbers; a connector is
finished when its tests pass and the spec is met. One that lacks something still runs, so old ones keep working.

- **S1** `connector.json` has a `title` and a `summary`: the summary is what `connectors_find` searches.
- **S2** `GUIDE.md` says how to use the connector as a whole: what it reaches, whose account, what order things go in.
- **S3** Every action has a `description`: what it does, in a sentence that also makes sense in a list.
- **S4** Every action says its `kind` (see "Kinds" below).
- **S5** Every argument in `input` has a `description`: its format, its unit, its default.
- **S6** Every action has a `guide` (see "The guide of an action"): `when`, `returns` and an `example` whose arguments fit
  `input`; an action that changes something also has `watch`.
- **S7** Every action is run in a test in `tests/`, with made-up data.

What the check can't see, and holds as much:

- One action does one thing, and says so in its name: a verb and a thing, `list_events`, `send_message`.
- Errors say what went wrong and what to do next, not only a number.
- Results are small: the fields that matter, a `limit` for lists. Say in the result when something was left out.
- An action that changes something returns what it changed (its id, its address), so it can be checked and undone.
- No secret, account name, address or path of a computer in the files: they come from `ctx.secrets` and `ctx.settings`.
- All files stay in the connector's folder, as below; nothing loose beside it.

## The guide of an action

The guide is written for an AI that has never seen the service and won't remember this session. It travels with the
action, so it can't be missed the way a rule in a memory or a rules file can:

- `connectors_describe` shows it, and a call with wrong arguments or one that fails brings it along.
- The first change through a connector in a session gives back its rules and guides and doesn't run, unless they were
  read before.
- The first look through a connector that has rules or a `watch` brings those with the result.

```js
guide: {
	when: "For the days ahead. For the weather now, use current_weather.",   // when to pick it, and when another
	returns: "{place, days: [{date, high, low, rain}]}, at most 7 days; degrees Celsius.",
	watch: "A place name can mean several cities: check `place` in the answer.", // limits, traps; for a change:
	                                                                         // what to check before, how to undo it
	example: { place: "Paris" },                                             // arguments of a call that works
},
```

**Where a thing you learn goes.** Write it where the next session gets it by itself, in the same turn, and never only in
the chat or a memory:

| What | Where |
|---|---|
| A limit, trap or fix of one action | its `guide.watch` |
| What holds for every action of a connector ("always the work account") | `rules` in its `connector.json` |
| How the service works, the order of steps | its `GUIDE.md` |
| The user's rule for every connector ("never send without asking me") | `{{folder}}/RULES.md`, one line each: every session gets it with these tools |

Write down what you have seen happen, not what you suppose. Correct a line that turned out wrong instead of adding one.

A connector bundled with Arbor (`{{builtin}}`) is read-only. To change one, copy its folder into your connectors
folder under the same name: yours then replaces it.

## The folder

```
{{folder}}/<name>/          name: lower-case words joined by "-", e.g. weather-api
  connector.json            title, summary, rules, default kind, per-action kinds
  actions.mjs               the actions (an ES module)
  GUIDE.md                  how to use it: what each action does, its limits, what to check before a write
  tests/<name>.test.mjs     node:test tests, run by connectors_test
```

Folders whose name starts with `_` or `.` are skipped.

`connector.json`:

```json
{
	"title": "Weather",
	"summary": "Today's weather and the forecast for a place, from a public API.",
	"rules": ["Say which place the answer is for: names repeat."],
	"default": "read",
	"kinds": { "save_place": "write" }
}
```

`actions.mjs`:

```js
export const actions = [
	{
		name: "forecast",                       // lower_snake_case
		description: "The forecast for a place: ...",  // what it does, what it returns, its limits
		kind: "read",                           // read | write | destructive
		input: {                                // JSON schema of args
			type: "object",
			properties: { place: { type: "string", description: "a city name" } },
			required: ["place"],
		},
		guide: {                                // for the AI that calls it: see "The guide of an action"
			when: "For the days ahead. For the weather now, use current_weather.",
			returns: "{place, days: [{date, high, low, rain}]}, at most 7 days; degrees Celsius.",
			example: { place: "Paris" },
		},
		timeoutSeconds: 30,                     // optional; the setting arbor.connectors.timeoutSeconds otherwise
		run: async (args, ctx) => {
			const key = await ctx.secrets.get("api_key", "The Weather API key (from your account page)")
			const res = await ctx.fetch(`https://api.example.com/forecast?q=${encodeURIComponent(args.place)}`, {
				headers: { Authorization: `Bearer ${key}` },
			})
			if (!res.ok) throw new Error(`The weather API answered ${res.status}`)
			return await res.json()             // any JSON value; keep it small
		},
	},
]
```

## Kinds: the permission line

- `read`: only looks, changes nothing. Called with `connectors_read`, which follows the user's "read files"
  auto-approve switch.
- `write`: changes something (sends, creates, edits, starts). Called with `connectors_act`, which follows the
  "execute commands" switch.
- `destructive`: deletes, cancels, revokes, wipes. `connectors_act` always asks the user first.

An action's kind is what `kinds` in `connector.json` says; otherwise the stricter of the action's own `kind` and
what its name says (a `delete_`/`remove_` name is destructive, `send_`/`create_`/`update_` and the like are write,
`get_`/`list_`/`search_` and the like are read: so a `delete_x` that calls itself read is still destructive); then
`default`; then `write`. Say `read` only for an action that really changes nothing.

## ctx: what an action gets

- `ctx.fetch(url, init)`: the standard fetch.
- `ctx.secrets.get(name, prompt?)`: a secret (an API key, a token). It lives in Arbor's vault, encrypted, and each use
  is logged. A plain name (`api_key`) is this connector's own; a name with a slash (`weather/api_key`) is one the
  user keeps in the vault for any connector (`vault_list` shows the names). When it is missing, the user is asked
  for it in a password box with your `prompt`; you never see it.
  `ctx.secrets.set(name, value)` keeps one the action obtained (a refreshed token). Never return a secret, put it in
  an error or log it. Arbor removes a secret it handed out from results, errors and logs when it appears word for
  word, but not one that was encoded or cut up.
- `ctx.settings.get(key, fallback)`, `ctx.settings.set(key, value)`, `ctx.settings.all()`: plain settings of the
  connector (an account id, a default place), kept in its data folder. Not for secrets.
- `ctx.dataDir`: a folder of the connector's own for files and caches, outside the connectors folder.
- `ctx.log(...)`: a line in Arbor's connector log (`console.log` goes there too).
- `ctx.connector`: the connector's name.

Each call runs in a child process of its own, with a time limit. The module is read again on every call, so a
change counts at once. Errors you throw reach you as the call's error: make their text say what went wrong.

## Tests

`tests/*.test.mjs`, with `node:test` and `node:assert`. Import the actions and call `run` with a small made-up
`ctx`; don't reach real accounts or change real data in a test, start a local server or pass a fake `fetch`:

```js
import assert from "node:assert/strict"
import test from "node:test"
import { actions } from "../actions.mjs"

const ctx = { fetch: async () => new Response(JSON.stringify({ temp: 21 })), log() {},
	settings: { get: (_k, d) => d, set() {} }, secrets: { get: async () => "made-up-key" } }

test("forecast reads the temperature", async () => {
	const result = await actions.find((a) => a.name === "forecast").run({ place: "Paris" }, ctx)
	assert.equal(result.temp, 21)
})
```

Run them with `connectors_test` (name of the connector). Then call the action for real.

## Checklist

- `connectors_status` shows your connector with no error, and `connectors_describe` shows the action as you meant
  it (its kind above all).
- `connectors_test` says that the tests passed and "The spec: met".
- You called the action for real and read what came back.
- What you learned on the way is in the guide.
