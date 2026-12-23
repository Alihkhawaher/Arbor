---
name: arbor-media
description: How to make pictures, change pictures, make speech, write down speech and make videos with Arbor's media tools on the user's own server (generate_image, edit_image, generate_speech, transcribe_audio, generate_video, read_media). Read it before the first media tool call of a task, and when a media tool fails.
---

# Media on the user's own server

Arbor's media tools send each request to the user's server (an OpenAI-style API): the session's OpenAI Compatible
provider, or the media server set in Arbor's settings. The tool saves what comes back in the working folder, and
the user sees the picture, or a player for the sound or video, in the chat.

## Which tools there are

A tool is there when the server's model list names a model that does it, or the user has set one (Settings, OpenAI
Compatible, "Media models"; the `arbor.media.*` settings). If the user asks for something whose tool you don't have,
the server named no model for it (or was off when this session started): say which model to set (`imageModel`,
`speechModel`, `transcriptionModel` or `videoModel`). Once this session is idle it gets the tool, so it is there from the user's next message. After a server that was off is started, a new session is needed. Don't reach the server another way (curl,
scripts): the tools carry the address, the key and the headers.

| Tool | Makes | Needs |
|---|---|---|
| `generate_image` | a picture from a description | `prompt` |
| `edit_image` | a changed picture from pictures and a description | `prompt`, `images` |
| `generate_speech` | a sound file of text read aloud | `text` |
| `transcribe_audio` | the text of what is said in a sound or video file | `path` |
| `generate_video` | a short video, often with sound | `prompt` |
| `list_media_models` | the list of the server's media models | nothing |
| `read_media` | lets you see a picture or video, or hear a recording | `path` |

## Choosing the model

Each tool that makes something takes a `model`. Without it, the user's or the server's default does the job, which is
right for a plain request. When the job needs something special (words in the picture, a change by reference pictures,
a language or dialect, a better or a quicker result), call `list_media_models` first and give the id that fits:

- Take a model that can do the job, by what the server says of it (`can`, `good_for`, `languages`, `voices`).
- `status` says whether it is loaded, and `seconds` how long it takes to load and to run. When the loaded one is good
  enough, it is the quicker choice; change the model when another does the job clearly better, or for many files.
- What a model can't do, the server refuses with a clear message. Choose again from the list; don't drop what the
  user asked for.

## Doing it well

- **Pictures.** Describe the picture fully in one prompt: subject, setting, light, style, framing. Leave `size` out
  unless the user asks for one; if you give one, keep both sides multiples of 32 (1024x1024, 1280x704, 768x512), as
  local servers need. Ask for more than one (`n`, at most 4) only when the user wants choices.
- **Changing a picture.** Give the picture's path in `images` (relative to the working folder) and say only what
  is to change. A `mask` is a png the size of the picture whose clear parts are changed. The original is kept.
- **Speech.** The tool lists the formats and voices this server has; leave `format` and `voice` out for the
  defaults. `language` (a tag such as ar-SA) and `dialect` are there only when the model takes them. A speech
  model speaks its own language: text in another language (Arabic read by an English model, say) comes out wrong,
  so choose a speech model for that language, and tell the user when the server has none.
- **Writing down speech.** `transcribe_audio` takes sound or video files, and writes in the language spoken.
  `language` (en, ar, ...) helps; `save_to` also saves the text as a file. To get it in another language,
  translate the transcript yourself.
- **Video.** Keep it short: 1 to 4 seconds unless the user asks for more (the tool says the longest the model
  makes). A video can take minutes (on a local server about a minute or more for each second), so tell the user
  it is on its way. Give `image` only when the user wants the video to start from a picture; the tool offers it
  only when the model can.
- **Model options.** When a tool has `options`, those are settings this server's model takes (a seed, steps,
  a negative prompt...). Use them only when the user asks for that, or after a result that needs it.

## Where files go

Without `path`, a file goes in the `media` folder, named after the prompt with the date and time. With `path` (no
extension: it follows the file's type), it goes there; a folder that exists means inside it. Nothing is ever
saved over a file that is there: a number is added instead.

## After the tool

The result says `Saved: <path> (<type>, <size>)`, and the user already sees or hears the file in the chat. So:

- Don't run commands (ffprobe, dir, ls, file) to check the file; the result already says what it is. To see
  what you made, use `read_media`.
- Tell the user in a line where it is saved. Don't describe what you haven't seen, and don't say it worked
  without the `Saved:` line.
- If the result says the file was turned into another format (an AVI into MP4, so it plays in the chat), that
  is expected.

## When it fails

The error names the field (`refused this (400, field voice)`) and the server says what was wrong: the value it got
and what it takes (for example, sizes in
multiples of 32, or the voices a model has). Change that field and try once more. If it fails again, give the
user the message as it is and ask; don't guess in a loop.

- Busy (503): wait the time the message gives, then try once more.
- Not found (404) for a whole kind of media: this server doesn't offer it; tell the user.
- No answer at all: the server may be off; tell the user, don't retry in a loop.
