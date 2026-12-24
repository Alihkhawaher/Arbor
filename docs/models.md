# Models

A provider is a line in one table (`src/models/table.ts`): its name, its address, which of five formats it speaks, and what it wants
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
- **Where a model is chosen** every provider is in sight, however many models another one has: of each the first few and the chosen one,
  then a line that opens the others. One that doesn't answer or has no models is there with the reason. In a search each hit says whose it
  is. A provider that is added, changed or removed shows at once in every open page, whoever did it. When a chosen model's provider was
  removed, the choice says so, and the setting stays as it is until another one is chosen. The page makes no new session with it. One that
  is made in another way has the model that was chosen last, else the first one that is known, else none until there is a provider, and
  its chat says so.
- **A provider's name** is that of its kind. When there is one of that name already, the form proposes another with its address, to be changed
  as one likes. Those that have the same name all the same are shown with their address beside it.
- **Thinking** has six levels: off, low, medium, high, highest, and the server's own. Each is said in the server's words, and a
  level that a model doesn't have becomes the nearest one that isn't more. Thinking that a provider sealed goes back to it as it
  came, as long as the chat before it hasn't changed. Behind vLLM, and at a server that isn't in the table, the models whose
  template begins the thinking by itself (QwQ, Qwen3 Thinking) may send only its end, `</think>`; Arbor tells the two apart there. When
  that end never comes, what was shown as thinking becomes the answer, unless the answer was cut at its longest length.
- **The cache.** A request begins with the same bytes as the one before. With a session's id, or marks where a provider wants them,
  its server finds what it has read. What a request took from there stands in its numbers.
- **llama.cpp** says how far it is with reading, its speeds, and how many of the tokens it guessed ahead were kept. Arbor asks for
  that and shows it. For other servers the speeds are measured and marked with "about"; an answer that was too short to measure
  shows none.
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
