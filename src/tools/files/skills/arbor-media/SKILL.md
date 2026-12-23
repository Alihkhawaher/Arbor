---
name: arbor-media
description: How to make and change pictures, make speech and videos, and write down speech with Arbor's media tools (generate_image, edit_image, generate_speech, generate_video, transcribe_audio, list_media_models, read_media). Read it before the first media tool call of a task, and when one fails.
---

# Media on the user's own server

The media tools send each request to the user's server, one with OpenAI's endpoints: the session's own provider when it lists such
models, else the media server in Arbor's settings. What comes back is saved in the session's folder, and the user sees the picture,
or a player for the sound or video, in the chat.

A tool is there when the server lists a model for it. If the user asks for something whose tool you don't have, say that the server
offers no model for it, or hasn't answered yet, and that the media server is set in Settings, Media. Don't reach the server another way (curl,
scripts): the tools carry the address and the key. `read_media` is always there: it shows you a picture, a video or a sound, if you take that kind. If you don't, it says so and lists
models that do: call it again with one of them as `model` ("provider/model", or only the id when it is the session's provider), and
that model tells you what is there. A video comes as itself or as pictures, by what the model takes.

Videos, most sounds, large pictures, and a part of a file (`from_seconds`, `to_seconds`) need ffmpeg on the user's computer. When the
message says that it is missing, tell the user to install it, or to give its whole path in Settings, Media.

## Choosing the model

You choose the model for each job; nobody else does. Call `list_media_models` once in a task and give the id that fits as `model`.

- Take one that can do the job, by what the server says of it: what it can, what it is good for, its languages and voices.
- See whether it is loaded, and how long it takes to load and to run. When the loaded one is good enough, it is the quicker choice;
  take another when it does the job clearly better, or for many files.
- What a model can't do, the server refuses with a clear message. Choose again from the list; don't drop what the user asked for.

## Doing it well

- **Pictures.** Describe the whole picture in one prompt: subject, setting, light, style, framing. Leave `size` out unless the user
  asks for one; then keep both sides multiples of 32 (1024x1024, 1280x704, 768x512), as local servers need. More than one (`n`)
  only when the user wants to choose.
- **Changing a picture.** Give its path in `images` and say only what is to change. A `mask` is a png of the same size: what is
  clear in it is changed. The original stays.
- **Speech.** Leave `format` and `voice` out for the model's own. A speech model speaks its own languages; text in another comes
  out wrong. So choose one for the language of the text, and tell the user when the server has none.
- **Writing down speech.** `transcribe_audio` writes in the language that is spoken; `language` (en, ar, ...) helps it. For another
  language translate the text yourself.
- **Video.** 1 to 4 seconds unless the user asks for more. It can take minutes, a minute or more for each second on a local server,
  so say first that it is on its way. Give `image` only when the video is to start from a picture.

## Afterwards

- The result names the file, and the user sees or hears it already. Don't run commands to check it. To see what you made, use
  `read_media`.
- Say in a line where it is. Don't describe what you haven't seen, and don't say that it worked when no file is named.

## When it fails

The message says what was wrong and what the server takes, such as the sizes or voices of a model. Change that one thing and try
once more. If it fails again, give the user the message as it is and ask; don't guess in a loop. When the server doesn't answer at
all, it may be off: tell the user.
