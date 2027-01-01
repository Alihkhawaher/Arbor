# Models

A provider is a line in one table (`src/models/table.ts`): its name, its address, which of six formats it speaks, and what it wants
to have differently. No code elsewhere asks for a provider's name. Whatever speaks one of the formats and isn't in the table is
added as *Another server*.

*Omni Server* in that table is the line for a server of one's own that has chat, pictures, speech and video behind one address, whatever
program it is, as long as it does what [media-api.md](media-api.md) says. The line begins with `http://localhost:8080/v1`.

| Format | Who |
|---|---|
| Chat completions | llama.cpp, LM Studio, Ollama, vLLM and most others |
| Responses | OpenAI |
| Messages | Anthropic, Claude at Amazon and Google, others that offer it |
| `generateContent` | Google |
| Amazon's frames | Messages in Bedrock's stream |
| A program | The user's own Claude Code or Codex, see below |

- **An address** may be typed as people type it: `localhost:8080` is enough. A key goes into the vault.
  It goes to no other address than the one it was typed in for, also in the moments of a change: the old key goes first, then the
  address changes, then the new key comes. A change that breaks off leaves a key missing, never one at the wrong address: it has to be
  typed again then. Another region, or another resource in Azure, is another address. Another path, or the
  same address with or without its `http://`, keeps the key.
  This holds for `providers.json`, too: beside a provider with a key stands the host that the key was given for, sealed by the vault, so no
  other program can write it. When the address there is changed by hand, nothing is sent. The provider's line and its form in the settings
  say why, and the key is typed in again there, or the old address is put back. Keys from before Arbor did this are for the address that
  they had at the first start. A server that leads on to another address isn't followed: neither the key nor the chat goes there.
- **The list of models** comes from the server. What it doesn't say (window, prices, whether it sees) is filled in from Arbor's own
  table of the big families, or stays unknown and shows as such. It counts for the provider as it is now: after a change of its address
  or its key, in this window or another one, or in a terminal, its server is asked anew.
- **A model by its name alone.** Where a name is written, as with `--model` in the terminal or by a model that starts a session, "Opus 5.5" finds
  `claude-opus-5-5` on whichever provider has it. "Opus 5" means version 5 where there is one, and an id as it is written goes before
  everything else. When several fit equally well, or two providers have it, they are listed; `provider/name` looks at one provider only
  (`src/api/named.ts`).
- **Where a model is chosen** every provider is in sight, however many models another one has: of each the first few and the chosen one,
  then a line that opens the others. One that doesn't answer or has no models is there with the reason. In a search each hit says whose it
  is. A provider that is added, changed or removed shows at once in every open page, whoever did it. When a chosen model's provider was
  removed, the choice says so, and the setting stays as it is until another one is chosen. The page makes no new session with it. One that
  is made in another way has the model that was chosen last, else the first one that is known, else none until there is a provider, and
  its chat says so.
- **A provider's name** is that of its kind. When there is one of that name already, the form proposes another with its address, to be changed
  as one likes. Those that have the same name all the same are shown with their address beside it.
- **Thinking** has six levels: off, low, medium, high, highest, and the server's own. Only those that a model has are offered: what its
  server says, with a llama.cpp what the template of its loaded model says, and else what its maker says of a model of that name. Some
  know only on and off, and some leave no choice. Each level is said in the server's words, and one that a model doesn't have becomes
  the nearest one that isn't more; it is off only for who asks for that. A level that the server refuses all the same is taken out: Arbor asks
  for the next lower one, says so in the chat, and doesn't offer it again until the next start.
- **A thought that a provider sealed** goes back to it as it came, as long as the chat before it hasn't changed. Behind vLLM, and at a server
  that isn't in the table, the models whose template begins the thinking by itself (QwQ, Qwen3 Thinking) may send only its
  end, `</think>`; Arbor tells the two apart there. When that end never comes, what was shown as thinking becomes the answer, unless the answer was cut at its longest length.
- **The cache.** A request begins with the same bytes as the one before. With a session's id, or marks where a provider wants them,
  its server finds what it has read. What a request took from there stands in its numbers.
- **llama.cpp** says how far it is with reading, its speeds, and how many of the tokens it guessed ahead were kept. Arbor asks for
  that and shows it. For other servers the speeds are measured and marked with "about"; an answer that was too short to measure
  shows none. How fast a server reads, for what depends on it, comes from the last requests to that model
  (`readSpeed` in `src/engine/store.ts`).
- **Pictures and files** go along when the model takes that kind; else a line says what was there. When they are too many for a
  request, the oldest are left out, half of them at a time, so that the cache breaks seldom.
- **A refused picture or file.** The failure names the files it may be about: the one whose place the server gives, or all that were
  sent, the likeliest first. A server in between, such as a proxy, may refuse a request for its bytes (413); that is told apart from
  a chat with too many tokens for the model, as making the chat shorter in words wouldn't help. A request that alone is more than an
  account may send in a minute is refused for good and isn't tried again.
- **What was used is counted** as far as the server said it, also when the request was stopped or broke off. Nothing is guessed.
- **Every failure is one of a few kinds** (`FailKind`), with the server's words and never a key in it. The engine decides by the
  kind ([turn.md](turn.md)).
- **The network** is Node's own `http` with limits of ours (`src/net`), as a server may read a long prompt for many minutes without
  a word. In VS Code its proxy settings hold.

## Claude with one's own subscription

It has no row of its own in the list of providers: the form of a new *Anthropic* begins with *Use your Claude subscription*, over the field
for a key. A press on it tries it at once, and *Use a key instead* leads back; one that didn't answer isn't kept then. It is an option:
nothing chooses it by itself, and Enter in the form goes with the key. In the terminal, `arbor providers add` asks for one of the two after
*Anthropic* is chosen, the key first. Once added it is a provider like any other, *Claude, with your subscription* (`claude-plan`), and can
stand beside one with a key. Arbor runs the Claude Code that the user installed, or that the Claude app brought along, unchanged, and that
asks Claude. What is used counts for the plan's limits.

- **Before the first use**: install Claude Code as its [page](https://code.claude.com/docs/en/setup) says, then press the button in
  Arbor. When Claude Code isn't there, is too old (before 2.1.355), or is signed in with a key instead of a plan, the form says so and what
  to do.
- **Where Arbor looks**: in the PATH and npm's folders below it, then where the makers' installers put the program. Only when it is nowhere
  there, and only on Windows, it takes the newest that the Claude app brought along, and the form says so beside the button. The app puts
  each update into a new folder, so Arbor looks anew for every request. A folder of the PATH that says nothing for a second, as on a network
  that is away, is left out until it answers or Arbor starts again. On macOS and Linux Arbor doesn't look in the apps, as it isn't known for sure
  where they have the program. Being signed in to the Claude app may not be enough for its Claude Code.
- **Which account.** A press on the button asks: the account that Claude Code uses on this computer, if somebody is signed in there with a
  plan, or another one. For another one Arbor starts Claude Code's own sign-in (`claude auth login`), which opens the browser; when that is done
  the form goes on by itself. *Cancel*, closing the form, the end of Arbor and ten minutes without an end leave nothing behind: Claude Code ends,
  but not the browser that it opened, and a provider keeps the account that it had. Arbor itself saves the provider as the form had it, not the
  page: VS Code throws a page away when another tab is chosen, and then the sign-in goes on and the provider comes into the list all the same. To
  begin anew for the same provider ends the one that waits.
- **Another account is a sign-in of Arbor's own.** Claude Code gets a folder for it, `accounts/<name>` in Arbor's data folder
  (`CLAUDE_CONFIG_DIR`), so the terminal, the Claude app and this computer's sign-in stay as they are, and two providers work side by side
  with two accounts. The provider keeps only the folder's name, which Arbor made; one without it uses this computer's sign-in. *Use another
  account* in the provider's form asks again. When no provider has a sign-in any more, Arbor signs out there and removes that folder, never another.
- **Whose subscription it is** stands beside the button, in the provider's own form and in the list: the mail address, asked anew each time one
  of these is opened, which takes a second, and at no other time. It is only shown: it is kept nowhere and told to no model. A program that waits
  for a chat's next message with another account than the one just read isn't used any more.
- **The sign-in is Claude Code's.** What it keeps in such a folder Arbor never reads, copies or shows, and the page of a
  sign-in is in no error and no log. On Windows and Linux that file isn't locked. In Auto an
  agent that would read it, by a tool or a command that names it, asks first, and in Secure it is refused ([asking.md](asking.md)). **In Bypass
  nothing asks**: an agent can read it there, as it can this computer's own sign-in in `~/.claude`. No search of Arbor's looks into these
  folders. Nor does Arbor give Claude Code a key: whatever in the environment would make it pay with one, or ask another server, is taken out.
- **Arbor keeps the work.** Claude Code gets none of its own tools, no settings, no hooks, no `CLAUDE.md`, and reads no file that a
  message names. It has Arbor's tools only. A call comes to Arbor, which asks, runs it and shows it like any other, and Claude Code waits
  for the result. So modes, checkpoints, sub sessions and shortening a chat are as with any provider. A Claude Code that brings a tool of
  its own all the same isn't used.
- **A program is only a cache of a chat.** As long as a chat goes on, it goes to the same program, for five minutes after its last answer,
  and at most four wait at a time. After a stop, after going back, with another model, or when a chat comes from another provider, a new
  one gets the whole chat. Earlier thinking doesn't go along then. When Arbor ends, they end. While one runs in a folder, Windows doesn't
  let that folder be renamed or deleted.
- **Beyond the plan.** Who has turned on extra usage at Anthropic can be billed beside the plan. When Claude Code says that this is so,
  Arbor stops the turn; that one request may be paid by then. *Beyond the plan: Go on* in the provider's settings turns this off. When the
  plan's limit is reached, the chat says until when.
- **What isn't there**: the price of a request, as the plan pays it; the level "off" for thinking; how much of the plan is used, which
  `/usage` in Claude Code shows.
- `src/models/program.ts` finds and runs a program, `src/models/chats.ts` keeps one for each chat, `src/models/accounts.ts` has the own sign-ins, `src/models/plan.ts` speaks with Claude
  Code. A part of what the two say to each other is in no page of its maker, so a new version may need a new Arbor. The tests have a
  made-up program; the real one, 2.1.355, was tried once against a made-up server, without an account.

## ChatGPT with one's own subscription

*Use your ChatGPT subscription* stands in the form of a new *OpenAI* in the same way, and makes *ChatGPT, with your subscription*
(`chatgpt-plan`). Arbor runs OpenAI's Codex, which the user installed or the Codex app brought along, and which the user signed in to. All
that stands above holds for it too, but for this:

- **Before the first use**: install Codex as its [page](https://developers.openai.com/codex/cli) says, type `codex` in a terminal and sign
  in there with ChatGPT. When it isn't there, is too old (before 0.180.0), isn't signed in, or is signed in with a key, the form says so.
- **Another account**: Codex gives the page for the sign-in, and Arbor opens it, only by https on OpenAI's or ChatGPT's own hosts; *The browser didn't open?* does so again. Its folder is `CODEX_HOME`.
- **Only Arbor's tools.** Arbor begins each chat in the way that Codex has for tools of another program alone: no commands, no changing of
  files, no web search, no MCP servers, no `AGENTS.md`, no hooks but those that a company prescribes. Codex must answer that it did so,
  or Arbor doesn't use it. The chat isn't kept among those of Codex.
- **Beyond the plan.** When the plan's limit is reached and there are credits, ChatGPT takes those. Arbor stops the turn as soon as Codex
  says that the limit is reached; *Beyond the plan: Go on* turns this off.
- **How much a model holds** Codex doesn't say, so Arbor counts with 272,000 tokens for each, the least that they have there. If Codex
  begins to shorten a chat by itself all the same, Arbor stops it and does so itself.
- **What isn't there**: the price of a request; a limit for the length of an answer; PDFs as they are; how much of the plan is used, which
  `/status` in Codex shows.
- `src/models/chatgpt.ts` speaks with `codex app-server`. The part for tools of another program is marked as experimental by its maker, so a
  new version may need a new Arbor. It was made after the source of Codex 0.180.0 and tried with a made-up program only, not yet with the
  real one.
