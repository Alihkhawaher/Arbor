# The media API

What a server that makes pictures, speech and video has to do so that Arbor, or any program written for OpenAI, can use it, and what
Arbor does on its side. The shapes are OpenAI's as they were documented on 2026-12-22. *Must*, *should* and *may* mean what they do
in RFC 2119. All paths are under an address that ends in `/v1`.

**Video has no living standard.** OpenAI closed its Videos API on 2026-09-24. The owner decided on 2026-12-22 that its **job API**
stays the one that is spoken here: it is the only one with a published schema.

## For every request

- **More than the standard has** goes into the body as further fields at its top (form fields in multipart), in `snake_case`:
  `steps`, `seed`, `negative_prompt`. No prefix, no object around them. OpenAI's own libraries send such fields with `extra_body`.
- **A field that the server doesn't know** it must ignore.
- **A field that it knows but can't do** it must refuse with 400 and its name in `param`, when it changes what is made: `model`,
  `voice`, `size`, `n`, `speed`, `response_format`, `output_format`, `background: "transparent"`, `input_reference`, `stream`,
  `stream_format`, `variant`, one picture too many. It must never drop a picture or a text in silence.
- **Advice** it may ignore: `instructions`, `quality`, `style`, `user`.
- `model` must be taken everywhere. Without it the server uses its own choice for that work.

## Errors

```json
{"error": {"message": "...", "type": "invalid_request_error", "param": "size", "code": 400}}
```

`message` and `type` must be there, `param` names the field or is null, `code` may be a number or a word: a client doesn't rely on
it.

| Status | `type` | When |
|---|---|---|
| 400 | `invalid_request_error` | A value that is wrong or can't be done |
| 404 | `not_found_error` | No such video, no such address |
| 500 | `server_error` | The model failed |
| 501 | `not_supported_error` | The address is there, but no model for it |
| 503 | `unavailable_error` | Busy, or stopping. With `Retry-After` |

**The one who reads a message is mostly a model.** So it says what was wrong and what to do about it, in a sentence or two: the
field, the value, what is possible.

- `"size" 1280x720: both sides must be multiples of 32, for example 1280x704.`
- `"voice" nova is not a voice of this model. It has: alba, jean.`
- `"seconds" 30: 20 at most.`
- `The video model is busy with another job. Try again in about 60 s.`

Nothing that a server answers may name a file, a folder or a place in its log. Those belong into its own log.

Arbor gives the message, the field, the status and the time to wait to the model as they came, and shows them.

## What a server can do: `GET /models`

Every model for media must be in the list, beside those for chat, with an object `media`:

```json
{"id": "a-voice", "object": "model",
 "architecture": {"input_modalities": ["text"], "output_modalities": ["audio"]},
 "media": {"endpoint": "audio/speech", "voices": ["alba", "jean"], "default_voice": "alba", "response_formats": ["mp3", "wav", "pcm"],
           "max_input_chars": 4096, "extra_params": ["dialect", "steps"], "dialects": ["..."]}}
```

| Work | `endpoint` | What helps to know |
|---|---|---|
| New pictures | `images/generations` | `default_size`, `output_formats`, `max_n`; `edits`: false when it can't change any |
| Changed pictures | `images/edits` | `max_images` |
| Speech | `audio/speech` | `voices`, `default_voice`, `response_formats`, `max_input_chars`, `dialects` |
| Writing down | `audio/transcriptions` | |
| Video | `videos` | `default_size`, `max_seconds`, `default_fps`, `input_reference`, the formats it sends |

In place of `endpoint` a server may give `kind` (`image`, `speech`, `transcribe`, `video`) and `can`, a list of what it does with it
(`generate`, `edit`, `reference`, `speak`, `transcribe`).

**Arbor** shows the whole object to the chat's model, which chooses by it, so a sentence there about what a model is good at is
worth something. The list is asked for again when it is older than five minutes. A tool is offered when there is a model for its
work. When a server says nothing of its models, only those with OpenAI's own names are known.

A kind of work may be turned off while the server runs. Its models leave the list, and a request for it is a 501 that says so
(`not_supported_error`). Arbor doesn't send such a request again until the model is back in the list.

## Pictures

`POST /images/generations`, JSON: `model`, `prompt`, `n`, `size` (`"1024x1024"` or `"auto"`), `quality`, `background`,
`output_format`.

`POST /images/edits`, multipart: the same, with `image` for one picture or `image[]` for each of several, and `mask`, a PNG whose
clear parts are changed.

```json
{"created": 1766400000, "data": [{"b64_json": "..."}], "output_format": "png", "size": "1024x1024"}
```

- The server must answer with `b64_json` when nothing else was asked for.
- Arbor takes `b64_json` and `url` (`https:`, `http:`, `data:`), and sends `quality`, `background`, `size` and `n` only when the
  model wrote them. Its key goes with a `url` only to the server itself.

## Speech

`POST /audio/speech`, JSON: `model`, `input`, `voice`, `response_format`, `speed` (0.25 to 4), `instructions`, and beyond the
standard `language` (as in `en-US`) and `dialect` (the model's own word). The answer is the sound itself.

- The server must be able to write `mp3`, and does so when no format is named. It should write `wav` and `pcm`, count `input` in
  characters, and send the true `Content-Type`.
- A voice it doesn't have is a 400 with those it has, never another voice in silence.
- Arbor always names a format: what the model wrote, else the first of `mp3`, `flac`, `wav` that the server has, as VS Code plays
  these. It always names a voice: what the model wrote, `default_voice`, the first of `voices`, `alloy`.

## Writing down what is said

`POST /audio/transcriptions`, multipart: `file`, `model`, `language` (as in `en`), `prompt` with words to expect, `response_format:
"json"`. The answer is `{"text": "..."}`. Translating is not a part of it: OpenAI is giving it up.

## Video

| | | |
|---|---|---|
| `POST /videos` | must | Begins, and answers with the job at once |
| `GET /videos/{id}` | must | The job as it is now |
| `GET /videos/{id}/content?variant=video` | must | The film; 400 or 404 before it is done |
| `DELETE /videos/{id}` | should | Takes it away, and ends it when it isn't done |
| `GET /videos/{id}/events` | may | How far it is, see below |
| `GET /videos` | may | All of them |

```json
{"model": "a-video-model", "prompt": "...", "seconds": "4", "size": "1280x720", "input_reference": {"image_url": "data:image/png;base64,..."}}
```

`seconds` is a text, as at OpenAI; a number may be taken too. `input_reference` is the picture that it starts from, as a `data:`
address or a file in multipart. A server that loads nothing from elsewhere refuses other addresses. Beyond the standard:
`negative_prompt`, `fps`, `num_frames` (counts more than `seconds`), `steps`, `cfg_scale`, `seed`.

```json
{"id": "video_1", "object": "video", "model": "a-video-model", "status": "in_progress", "progress": 40, "created_at": 1766400000, "completed_at": null,
 "seconds": "4", "size": "1280x704", "error": null, "expected_seconds": 35, "expected_reason": "1 job ahead; 8 steps of about 2 s"}
```

- `status` is `queued`, `in_progress`, `completed` or `failed`, `progress` goes from 0 to 100, `error` has a `message` as above.
- `seconds` and `size` say what is made, not what was asked for.
- `expected_seconds` goes beyond the standard: how long it will still take. With it the server should send `Retry-After`, a quarter
  of that, 2 to 30 s.
- A film is kept until it is deleted or its room is needed, then its id is a 404.
- It should be MP4 with H.264 and MP3: that plays with its sound in VS Code. AAC, which is usual in MP4, stays silent there.

Arbor follows the events, or asks every quarter of `expected_seconds`, else every five seconds, for thirty minutes at most. It also
takes `cancelled` and `expired` for an end. It deletes the job when it has the film, and when the user stops. A film or a sound in
it that VS Code can't play is converted with ffmpeg when that is installed.

## How far it is

Arbor asks for a stream. That shows how far the work is, and nothing in between takes a long silence for a dead connection. Each
event has a name and JSON, in which `type` has the name again.

| Work | Asked for by | On the way | At the end |
|---|---|---|---|
| New pictures | `stream: true`, `partial_images` | `image_generation.partial_image` (`b64_json`) | `image_generation.completed` |
| Changed pictures | the same | `image_edit.partial_image` | `image_edit.completed` |
| Speech | `stream_format: "sse"` | `speech.audio.delta` (`audio`: pieces of the file) | `speech.audio.done` |
| Writing down | `stream: true` | `transcript.text.delta` (`delta`) | `transcript.text.done` (`text`) |
| Video | `GET /videos/{id}/events` | The whole job at every change | The job with its last `status` |

- **Beyond the standard**, any event may have `phase` ("loading", "sampling"), `step` and `steps`, `percent` and `expected_seconds`.
  Arbor makes a line of them. Events whose name a client doesn't know it must pass over.
- An event `error`, with an error as above, ends the stream.
- Closing the stream ends the work, but for a video: that goes on until it is deleted.
- **A server without streams must still work.** When it refuses with 400 or 422 and names one of these fields, Arbor asks again
  without them. When it answers plainly, that is taken. A video without events is asked for again and again.

## Where this comes from

OpenAI's reference for [images](https://developers.openai.com/api/reference/resources/images), [speech and
transcription](https://developers.openai.com/api/reference/resources/audio),
[videos](https://developers.openai.com/api/reference/resources/videos) and
[errors](https://developers.openai.com/api/docs/guides/error-codes).
