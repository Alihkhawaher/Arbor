# What reaches out

## MCP servers

`~/.arbor/connect/mcp.json`, in the form other programs use (`mcpServers`), so an entry can be pasted as a server's page gives it.
Programs on this computer, servers on the web (streamable HTTP and the older form with events), and signing in by the browser
(OAuth).

- **Secrets don't stay in the file.** A key typed into an entry moves to the vault, and `${vault:name}` stands in its place.
  `${env:NAME}` reads a variable.
- **The list of tools is kept.** A chat has the same tools before a server is up, and a server starts when it is first called. One
  that has ended is started again.
- A tool's own word decides whether it asks: `readOnlyHint` runs, `destructiveHint` always asks, the others ask in Auto. In Plan
  mode only the first kind runs.
- **Exa's web search** is there from the start, as it needs no key. Its server is asked for its tools at the very first start, before the
  user does anything (the owner, 2026-12-23), so that the first chat has a web search. It gets the program's name and version, no more.
  Without a network that costs no time and shows no error. Whoever removes it doesn't get it again.

## Connectors

Connectors are tools that the agent uses. They are no way to steer it from elsewhere ([README.md](README.md), "What Arbor wants to be").
A connector is a folder of small actions that the model writes itself, for a service, a device or a calculation that will be needed
again. It belongs to no project: every session can use it from its next step on. How one is built, with its rules and an example, is
written for the model in `src/connect/files/BUILD.md`. What matters behind that:

- **Five tools, however many connectors there are**: find, guide, read, act, test. A hundred connectors cost a chat nothing until it
  looks for one.
- **The guide comes by itself.** Nobody reads a file of rules in time. So the first change through a connector in a session gives
  back its guide and does nothing, the first look brings what to watch for, and a call that fails brings the action's guide.
- **Nothing runs before its tests pass**, for the files as they are now.
- **Guards** hold an action back: always, until other actions ran in the same session, or until its own check says yes. Arbor
  remembers the strictest guard it has seen. An action that lost a part of it asks the user until they agree.
- Each call has a process and a time limit of its own.

*Quick checks* comes along as an example.

## The vault

Keys and passwords, each one sealed by itself (AES-256-GCM) and tied to its name, with a log of who read or changed what.

- **No model sees a value.** It sees names, and can ask the user to type one in (`vault_ask`). Connectors, MCP servers and providers
  read them in the program. If a connector gives one back, it is cut out of the answer, in base64 and in an address too.
- **A connector has its own secrets**, by plain names. One with a slash in it (`weather/api_key`) is the user's for any connector.
  Those of other connectors, of providers and of MCP servers it never gets.
- **The key** is kept by the system: on Windows sealed for this user, on macOS in the keychain, on Linux in the desktop's keyring;
  where there is none, in a file that only the user can read. So the extension and the terminal share one vault. A key that can't be
  read is an error and never a reason to make a new one.
- A secret of a provider goes only to that provider's address. When its address changes, the key has to be given again.
- On its page a value shows only while the user wants to see it, and that is logged.

## Pictures, speech, video

Made by a server with OpenAI's endpoints for them ([media-api.md](media-api.md)): the session's own, when it lists models for that,
else the media server in the settings. Arbor never picks a model. The chat's model reads the list with what the server says of each,
and names one.

- `generate_image`, `edit_image`, `generate_speech`, `transcribe_audio`, `generate_video` and `list_media_models` are there when the
  server has a model for them. What is made is saved in the folder `media` of the project, never over a file that is there, and
  shown or played in the chat.
- `read_media` shows the model a picture, a video or a sound. One that takes no videos gets pictures from it at even times. One that
  takes no pictures can have another model look and tell.
- Videos, most sounds and large pictures need ffmpeg, which the user installs.
