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
- **S8** Every destructive action has a `guard` (see "Guards"): blocked, the steps that must come first, or a check, and why.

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

## Guards: what protects the user

You write these actions yourself, so think as you write one of what it could break when it is called wrongly: with the
wrong id, too early, twice, on the live system instead of the test one. Then put a guard on it. Arbor holds the guard, so
it counts in every session, whatever the AI there knows or forgets. A command or a script has nothing like it: that is why
a dangerous step belongs in a connector.

```js
// Runs only after these ran in the same session, without an error:
guard: {
	why: "Wiping can't be undone, and names are easy to mix up.",   // the danger, in words the user understands
	after: [
		{ action: "show_device", same: ["device"] },               // for the same device
		{ action: "back_up", same: ["device"], minutes: 60 },      // no longer than an hour ago
	],
},

// Looks for itself whether it may run now. true lets it run; a text refuses, and is the reason:
guard: {
	why: "The site is live: a release while orders come in loses them.",
	check: async (args, ctx) => {
		const { open } = await (await ctx.fetch(`https://shop.example.com/orders?site=${args.site}`)).json()
		return open === 0 || `${open} orders are still open on ${args.site}: wait until they are done.`
	},
},

// Doesn't run at all:
guard: { why: "It pays out real money. The user does this by hand.", blocked: true },

// In short: a reason alone blocks, a function alone is the check.
guard: "It pays out real money. The user does this by hand.",
guard: async (args) => args.host !== "live" || "Only for test hosts.",
```

- **Hold it (`after`)** when there is a safe order: look before you delete, back up before you change, a test or a dry run
  before the live one, a draft before you send. If the step isn't there yet, write it: an action that shows exactly what
  would be hit. `same` names the arguments that must be equal in both calls; use it whenever the step is about one thing.
- **Check it (`check`)** when the state decides, not the order: a recent backup is there, nobody is signed in, the amount is
  below a limit, the target is a test one. It gets the action's `args` and `ctx`, runs right before the action every time,
  and only looks. Only `true` lets the action run: anything else refuses, and so does an error. Say in the text what is
  wrong and how to put it right. Test it in `tests/` with `action.guard.check`: a call it lets run and one it refuses.
- **Together:** `after` and `check` can stand in one guard; both must be met.
- **Block it (`blocked`)** when no order makes it safe, when you aren't sure what it does, or when it did harm: money,
  accounts and rights, whole systems, what can't be undone. Tell the user that you blocked it and why.
- **Which actions:** every destructive one must have a guard. Think of the `write` ones too: sending to many people,
  paying, publishing, restarting or changing something live, and anything that costs money.
- **`why` is yours to fill in,** with the real danger ("deletes the mailbox and its archive"), not "dangerous".
- **A step counts only when it worked:** it must throw when it fails or finds something wrong, not return quietly.
- **A guard is the user's to lift.** Arbor keeps the strictest protection it has seen of an action. One that lost its
  guard or a part of it, or that no longer counts as destructive, asks the user before it runs again. Don't rename or copy
  an action to get rid of its guard, and don't do its work with a command.
- **New code asks once.** When any file of the connector but its tests and `.md` texts changed since a guarded action was
  last let through, the user is asked at its next run, as a helper or a step may hold less than before. Steps done
  before the change don't count any more: do them again. So finish and test a connector before you use it for real, and
  keep dangerous actions in a connector that seldom changes.
- **Keep a check whole.** What it goes by stands in the connector's own files, not in a package, in `ctx.settings` or in a
  file elsewhere: Arbor can't see a change there.
- A step of another connector is written `connector.action`.
- A destructive action still asks the user each time, after its guard.

## Where a thing you learn goes

Write it where the next session gets it by itself, in the same turn, and never only in the chat or a memory:

| What | Where |
|---|---|
| A limit, trap or fix of one action | its `guide.watch` |
| A danger: it did harm, or nearly | its `guard` |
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
		// guard: { why, after, check, blocked } // for a dangerous action: see "Guards"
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
- `destructive`: deletes, cancels, revokes, wipes. `connectors_act` always asks the user first, and it must have a guard.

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
- Everything that could do harm has a guard, and you told the user what you blocked and why.
