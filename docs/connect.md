# What reaches out

## MCP servers

`~/.arbor/connect/mcp.json`, in the form other programs use (`mcpServers`), so an entry can be pasted as a server's page gives it.
Programs on this computer, servers on the web (streamable HTTP and the older form with events), and signing in by the browser
(OAuth).

- **Secrets go into the vault, as far as Arbor can tell them.** A key typed into an entry moves there, and `${vault:name}` stands in
  its place. It is told by its name: a variable, a header, an option, a part of an address, a field of JSON, or a pair in a list with `;`
  as databases have it. What has no such name **stays in the file as it was typed**: a key alone among the arguments, in the path of
  an address, or under a name that says nothing. Write `${vault:name}` there yourself. `${env:NAME}` reads a variable.
- **A key is for the address it was typed in for.** When an entry gets another server, or is copied, the key has to be typed in again. To
  a far server a key goes only by https; http is for this computer and the user's own network.
- **What a server is**: its address, or its command, arguments, folder and environment. When one of these changes, the lasting yeses for
  its tools end.
- **Nothing starts from the file alone.** A server that is new in `mcp.json`, or was changed there, waits: it isn't started or asked
  anything, and it gets no secret. Its page in the settings shows the whole entry, and *Start* there is the user's yes, as is adding or
  saving a server on that page. A chat says once that one waits, with its command or the site of its address. No tool, hook or session can
  give this yes. It is kept sealed with the vault's key, for this name and this entry only: back as it was, it starts again. Switching a
  server on is no yes to what it is, and one that the user switched off isn't switched on by the file.
- **What decides is sealed too**: which tools only read or can't be taken back, which secrets an entry may read, and which lasting yes was
  taken back. A list of tools in `mcp-kept.json` that Arbor didn't write is none, and the server is asked for it again.
- **The yes holds against what is written into Arbor's files, and not against everything**: not against another program put in the
  place of the one allowed, a newer package that `npx` fetches, an older state of a file put back whole, or a program of the user's that
  opens the vault itself.
- **`autoApprove`** names tools that run without a question. It counts as far as it stood in the entry when the user said yes, or was
  switched on the page. What is written into the file later is passed over.
- **What was there before Arbor asked for this** counts as allowed, when it had been started, and what was kept before Arbor sealed it is
  sealed as it is. That is looked at once in the life of a vault, at the first start, and never in a vault that is new. The servers of the
  Arbor before this one count too when they are brought over: within a quarter of an hour, or later if its file is still as it was at the
  first start.
- When the vault can't be opened, no server but the two for the web search starts, and the page says so, with the reason.
- **The list of tools is kept.** A chat has the same tools before a server is up, and a server starts when it is first called. One
  that has ended is started again.
- *Runs without asking* stands beside each tool. Until the user switches it, a tool's own word decides: `readOnlyHint` runs,
  `destructiveHint` always asks, the others ask in Auto. In Plan mode only the first kind runs.
- Pictures and other files that tools give are kept with the session, and go when it is deleted.
- **Web search from the first start.** Two services come along that need no account and no key: Exa and Firecrawl. They are asked for their
  tools at the very first start, before the user does anything, so that the first chat has a web search. They get the program's name and
  version, no more. Without a network that costs no time and shows no error.
  - **One setting says how much, *Web search*:** *Off*, no search tools; *Basic*, searching; *Full*, searching and reading pages, with every
    tool of the two. *Full* is chosen from the start.
  - **Nothing of it asks**, in Auto and Plan neither, and no entry of theirs waits for a yes, whatever it is called and whatever stands in it
    besides: Arbor knows them by their address. Whoever wants a question before a tool switches its *Runs without asking* off.
  - **A new Arbor brings one that is new, once**, into the list that is there. What the user took out or switched off stays so. Who took
    out Exa has Firecrawl, until that is taken out, too.
  - **When one refuses for the limit of what is free**, or can't be reached, the model reads which tool of the other does the same. When both
    do, it reads what to tell the user: that it works again later, or with a free key in the entry's headers.
  - Firecrawl's own words for its tools are long, 5000 tokens in every request. Arbor offers the first paragraph and the short arguments.

## Connectors

Connectors are tools that the agent uses. They are no way to steer it from elsewhere ([README.md](README.md), "What Arbor wants to be").
A connector is a folder of small actions that the model writes itself, for a service, a device or a calculation that will be needed
again. It belongs to no project: every session can use it from its next step on. How one is built, with its rules and an example, is
written for the model in `src/connect/files/BUILD.md`. What matters behind that:

- **Five tools, however many connectors there are**: find, guide, read, act, test. A hundred connectors cost a chat nothing until it
  looks for one.
- **The guide comes by itself.** Nobody reads a file of rules in time. So the first change through a connector in a session gives
  back its guide and does nothing, which the row says ("Read how … works"). The first look brings what to watch for, and a call that fails brings the action's guide.
- **Nothing runs before its tests pass**, for the files as they are now. Code from anywhere else (`node_modules`, another connector, a
  link out of the folder) isn't loaded, as nobody would notice its change. Not covered is what a connector's code does by itself: a
  file that it reads and runs as code, or another program that it starts.
- **What models wrote stays theirs.** A new session is told what connectors there are, with the notes in `connectors/RULES.md`, as
  notes of earlier sessions. What the user wants of connectors belongs in the user's rules.
- **Guards** hold an action back: always, until other actions ran in the same session, or until its own check says yes. Arbor
  remembers the strictest guard it has seen. An action that lost a part of it asks the user until they agree, but in Bypass.
- An action that only reads asks when an address among its arguments leads into the user's own network, as the web tool does.
- Each call has a process and a time limit of its own.

*Quick checks* comes along as an example. A newer version takes its place as long as nobody changed it.

## The vault

What nobody else should read, each entry sealed by itself (AES-256-GCM) and tied to its name, with a log of who read or changed what.

| Kind | Stands open on its page | Hidden | Who gets it |
| --- | --- | --- | --- |
| Sign-in | site, user | password, key of the one-time codes | Arbor's browser, on this site only: user and password |
| Card | holder, valid until, the last four digits | number, code | Arbor's browser, in a payment form on any `https` site, after your yes |
| Key | nothing | its value | connectors, MCP servers and Arbor itself |
| Note | nothing | its text | nobody but the user |

- **Four kinds:** *Sign-in* (site, user, password), *Card* (number, holder, until when, code), *Key* for connectors, MCP servers and Arbor
  itself, and *Note* for yourself. What was in the vault before there were kinds is a key. The page finds an entry by its words and by its
  kind. A row shows what may be seen: the site and the user, a card's last four digits. All else is dots until you press the eye, and
  again after half a minute or when you leave the page.
- **A site is a whole address**, `https://shop.example`: type `shop.example` or paste the address of its sign-in page.
- **To change one**, only what you type is replaced: a password that you leave empty stays. A note's words are shown for it.
- **A sign-in goes to its own site and nowhere else.** A site is a whole origin: not `www.shop.example`, no other port. There it is filled in
  without a question, unless its switch below is on. Anywhere else it is refused, and that stands in the log. One for an `http://` address is kept, and filled in only when
  that is this computer. The site is sealed with the password, so nobody can point it to another one from outside.
- **A sign-in typed by hand** in Arbor's browser is compared with those in the vault: new, the same, or with another password. It is kept
  only when the user says so. Comparing alone isn't logged.
- An entry keeps its name and its kind. A key made for connectors is asked for by its name; a sign-in has never the name of a key.
- **A card goes into a payment form** on any `https` site, or on this computer. How the browser fills it in, and what the model has of it:
  [Beside the agent](beside.md).
- **"Ask me each time"** is a switch of each entry, off at first, and on for a card, also for one that was in the vault before there was
  this switch. With it on, the vault itself asks you before each use, in Bypass and in a
  schedule too: the question names the entry, the site and who wants it. Only your press is a yes, not Enter, and it counts for this
  one step. No model, tool or hook sees the question or answers it; of a no the model hears that you didn't allow it. The switch is
  sealed with the value, so nobody turns it in the file.
  - A connector asks when it needs the key. An MCP server gets its key when it starts, so it asks for the first call and keeps the key
    until it stops. It doesn't start by itself then; saving it or *Start again* on its page is your yes.
  - A note has no such switch, as nobody but you gets it, nor has a key that Arbor needs by itself, such as a provider's.
- The first start of an Arbor that knows these kinds makes a copy of the vault as it was, `vault-before-kinds.db` beside it, sealed with
  the same key. All that was in the vault is a key and keeps its name. The copy stays until the user deletes it, with what is removed from
  the vault later.
- **No model sees a value.** It sees names, and can ask the user to type one in (`vault_ask`). Connectors, MCP servers and providers
  read them in the program. If a connector gives one back, it is cut out of the answer, in base64 and in an address too. One of
  fewer than eight characters is cut out only as a whole word, and one of fewer than four not at all.
- **A connector has its own secrets**, by plain names. One with a slash in it (`weather/api_key`) is the user's for any connector.
  Those of other connectors, of providers and of MCP servers it never gets.
- **The key** is kept by the system: on Windows sealed for this user, on macOS in the keychain, on Linux in the desktop's keyring;
  where there is none, in a file that only the user can read. So the extension and the terminal share one vault. A key that can't be
  read is an error and never a reason to make a new one. Windows seals it through its own PowerShell, also where a company's policy
  holds that to its own commands. One start of it makes the seal and looks that it opens again. Where PowerShell is
  forbidden altogether nothing is kept, and the error says so.
- A secret of a provider goes only to that provider's address, and so do the key of the media server (`media/key`) and those of MCP
  servers. When the address changes, the key has to be given again. In the moment of such a change a key may be missing, but none goes to
  the wrong address.
- Before something becomes public, and before a question goes to an adviser, Arbor looks whether a value of the vault is in it
  ([tools.md](tools.md#before-something-becomes-public)). That happens inside Arbor alone, and what is told is the entry's label and the place.
- **Sync** on the vault's page, beside *New*, brings it together with the vault of Arbor's Windows app. The page shows a number to compare
  with the one there, and *Cancel*: nothing goes over until you say yes in the Windows app. Afterwards a line says what came of it, and what
  failed with its reason behind a press. A sync goes on when you leave the page, and one that ended meanwhile is told once, when you are
  back; the line goes with the page. Without the Windows app there is no button, and a line says what it would need.
- To see or copy a value on its page is logged. A copied one is taken out of the clipboard after a minute, where the page may look there.

### The sync with the Windows app

By hand, from the vault's page: *Sync* starts Arbor's installed Windows app (0.1.26 or later) or brings it to the front, and both show the
same number. There you see what would be updated and what would be deleted, untick what you don't want, and say yes. Without that
yes nothing is written on either side, and no value leaves this vault. No model, tool, command or setting can start a sync.

- **What takes part:** your own sign-ins, cards, notes and keys, those of connectors too, and the key of a model server that both have at the
  same address. It stays out where a server can have more secrets than one, as Amazon Bedrock with an access key: half of a sign-in is of no
  use. What Arbor keeps for itself, for MCP servers, GitHub and media, and every sign-in to an account stay out, and the Windows
  app isn't told their names.
- **What the Windows app hears before your yes:** of each entry its name, label and kind, what stands open of it, its switch, when it was
  last changed, and a mark that tells equal from different; and the addresses of your model servers. An entry that is damaged is named as
  such, so that nobody takes it for deleted. So is one with half an emoji in a field, as a cut text can have: the Windows app couldn't read it,
  and Arbor doesn't change a password on the way. In a label that half becomes "�". If the vault can't be opened, no sync begins.
- **What it asks for goes by that list.** A name that didn't stand in it is neither given nor removed. An entry that was changed since then
  stays as it is ("It changed meanwhile. Sync again."). What comes goes through the same checks as what you type in.
- **"Ask me each time"** comes along with an entry, and a sync never switches it off.
- **A server's key** works at once, and is written only while the server still has the address of the list. When its key is deleted, the server
  stays set up, also one that needs a key: it says so when it is used next.
- **The way** is the standard input and output of that one program, which is looked for only where its installer puts it. Values are in
  memory on the way, in no file, log or error. The vault's log says of each entry "the Windows app, by a sync", and the history names their labels.
- *Cancel*, closing the window and ten minutes end it. What you had said yes to by then stays done.

## Pictures, speech, video

Made by servers with OpenAI's endpoints for them ([media-api.md](media-api.md)): the media server in the settings, the session's own
server, and every other provider that says in its list of models which of them do such work. So a provider that was added once serves all
sessions, whatever model they chat with. A provider that lists only names, as OpenAI does, serves the sessions that chat with it. Arbor
never picks a model. The chat's model reads the list with what each server says of its models, and names one. With several servers the
list has the server before the model (`omni/painter`); a name alone means the first server that has it, in the order above. Each server
gets only its own key; of two providers at one address a session has the key of its own. The title of a call names the server when it
isn't the session's own. One that doesn't answer holds up neither the others nor, after its first two seconds, a turn.

- `generate_image`, `edit_image`, `generate_speech`, `transcribe_audio`, `generate_video` and `list_media_models` are there when one
  of these servers has a model for them. What is made is saved in the folder `media` of the project, never over a file that is there, and
  shown or played in the chat.
- **The tools name the models** that do their work, by their names alone. A chat keeps the words that it began with, so that its beginning
  stays the same for the server's cache. When there are other models by its next message, or it goes on with a model of another server, the
  model reads that behind the message: which there are now for the tools it has.
- **A kind of work can be turned off at the server** while it runs. It answers 501 then. That isn't tried again: its words stand in the
  chat, and before the next request to that server its list is read anew. What is on again works at once.
- **`show_media` shows files to the user**: pictures, videos, sounds and PDFs of this computer, one or several, with a caption. They stand
  large in the chat, to look at or to play. The model gets their names and nothing of what is in them. So nothing asks, but a file on
  another computer; in Secure it is for the project's files. In the terminal the caption and the paths stand in the row.
- `read_media` shows the model a picture, a video or a sound. One that takes no videos gets pictures from it at even times. One that
  takes no pictures can have another model look and tell.
- Videos, most sounds and large pictures need ffmpeg, which the user installs.
