# Building a connector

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
4. Do it in the same turn: write the action and its test, run `connectors_test`, then call the action.

A connector bundled with Arbor (`{{builtin}}`) is read-only. To change one, copy its folder into your connectors
folder under the same name: yours then replaces it.

## The folder

```
{{folder}}/<name>/          name: lower-case words joined by "-", e.g. weather-api
  connector.json            title, summary, default kind, per-action kinds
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
- `GUIDE.md` says what each action does and anything to check before a write.
- The test passes.
