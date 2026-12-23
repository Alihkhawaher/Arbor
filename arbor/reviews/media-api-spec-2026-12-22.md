# Media API spec: one standard for the server and the client (2026-12-22)

A review, not a change: no code was edited and no server was contacted. It covers pictures, speech, transcription
and video between two sides:

- **Server**: a llama.cpp fork with media endpoints (`tools/server/server-media.cpp`, routes in
  `tools/server/server.cpp`).
- **Client**: Arbor (`apps/vscode/src/sdk/fork-media-api.ts`, `fork-media-generate-tools.ts`,
  `fork-media-convert.ts`).

MUST, SHOULD and MAY are used as in RFC 2119. Paths are under the base URL, which ends in `/v1`.

## 1. What the standard is today

Read from OpenAI's API reference on 2026-12-22 (sources in section 9). Four findings change the picture:

| Area | OpenAI's state on 2026-12-22 |
|---|---|
| Videos API (`/videos`, Sora 2) | **Shut down on 2026-09-24**, "no one-to-one replacement". The reference is kept as history. |
| Speech (`/audio/speech`) | Live, but every speech model is deprecated; shutdown 2027-01-06. |
| Translations (`/audio/translations`) | Deprecated; shutdown 2027-02-26. |
| Image variations | Said to be retired (HTTP 410 since 2026-05-12), but not confirmed: OpenAI's deprecations page had no entry for it on 2026-12-22. |

So for video there is **no live standard**. The neighbours differ: OpenRouter has an asynchronous `POST /videos`
with its own job shape (`pending`, `polling_url`, `unsigned_urls`); LocalAI has a synchronous `POST /video` that
answers `data[].url` or `b64_json`; upstream llama.cpp and vLLM have no video endpoint. No surveyed API has a
`POST /videos/generations`.

**Decision D1.** The target is OpenAI's shapes as documented on this date, frozen where OpenAI has retired them.
For video that is the OpenAI Videos job API: it is the only shape with a published schema, and the client already
speaks it. It is a frozen reference, not a live service. **Decided by the owner on 2026-12-22: OpenAI's job API (Q1).**

### Unknown fields, errors, vendor extensions

- **Unknown request fields at OpenAI**: the reference does not say. Only community reports show a 400
  ("Unrecognized request argument supplied"). OpenRouter documents the opposite for chat: an unsupported parameter
  is ignored. Upstream llama.cpp ignores `instructions` on speech and rejects formats it cannot write.
- **Error shape at OpenAI**: `{"error": {"message", "type", "param", "code"}}`; `param` and `code` may be null or
  absent; `code` is a string such as `model_not_found`. Statuses: 400, 401, 403, 404, 429, 500, 503.
  Upstream llama.cpp sends `{"error": {"code": <HTTP status as a number>, "message", "type"}}` and adds
  `not_supported_error` (501) and `unavailable_error` (503).
- **Vendor extensions**: the de facto standard is **extra top-level fields in the request body**.
  - The OpenAI SDKs send them with `extra_body` (also `extra_query`, `extra_headers`) and read unknown response
    fields as extra properties.
  - vLLM: "directly merge them into the JSON payload", or `extra_body`.
  - Upstream llama.cpp: top-level fields on `/v1/chat/completions` and `/v1/audio/speech` (`lang`, `seed`,
    `cfg_scale`, `flow_steps`); an `extra_params` object only where a request is converted from another API.
  - LocalAI: top-level fields (`fps`, `num_frames`, `step`, `cfg_scale`, `seed`, `language`), plus a `params` map
    of strings for backend options.
  - OpenRouter: `provider.options.<provider slug>`, a namespace that fits a router, not one server.
  - Nobody surveyed uses an `x-` prefix for body fields.

**Decision D2.** Vendor parameters are top-level, snake_case body fields (form fields in multipart). An OpenAI SDK
client sends them with `extra_body`. No `x-` prefix, no namespace object.

**Decision D3 (one rule for fields).**
- The server MUST ignore a field it does not know.
- The server MUST answer 400 with `error.param` when it knows the field and cannot honour a value that changes
  what is made: `response_format`, `output_format`, `speed`, `size`, `n`, `voice`, `input_reference`, a second
  picture, `stream`, `stream_format: "sse"`, `variant`.
- The server MAY ignore advisory fields: `instructions`, `quality`, `style`, `moderation`, `user`,
  `safety_identifier`.
- The server MUST NOT drop content input in silence.

**Decision D4 (errors).** Every error is JSON `{"error": {"message", "type", "param", "code"}}` with the matching
HTTP status. `message` and `type` MUST be there; `param` MUST name the field for a 400 about one field, else be
null. `code` stays the numeric HTTP status, as in upstream llama.cpp (Q6, decided 2026-12-22). The client MUST
show `error.message` and MUST NOT depend on the type of `code`.

**Decision D5 (messages an agent can act on; owner, 2026-12-22).** The caller is often a model, so `message` MUST
tell it what it did wrong and how to put it right, in one or two sentences: the field, the value received, and what
is accepted (the list, the range or the rule), or what to do instead. No stack traces, no file paths, no internal
names. The same holds for a job's `error.message` when a video fails. For example:

- `"size" 1280x720: both sides must be multiples of 32, for example 1280x704 or 768x512.`
- `"response_format" ogg: this server writes mp3, wav or pcm.`
- `"voice" nova is not a voice of this model; its voices are alba and jean (GET /v1/models lists them).`
- `"seconds" 30 at 24 fps is 721 frames; at most 481 are made (20 s). Ask for 20 seconds or less.`
- `"input_reference": this video model can't start from a picture; send the prompt alone.`
- `The video model is busy with another job; try again in about 60 s.` (503, with `Retry-After: 60`)

The client MUST pass `error.message`, `param` and the status to the model unchanged, so it can correct its call.

| Status | `type` | When |
|---|---|---|
| 400 | `invalid_request_error` | A bad or unsupported value; `param` names it. |
| 404 | `not_found_error` | An unknown `model` or video id; a retired route. |
| 501 | `not_supported_error` | The endpoint exists but no model for it is configured. |
| 503 | `unavailable_error` | Queue full, the device is busy, the server is stopping. SHOULD carry `Retry-After`. |
| 500 | `server_error` | The model failed. |

## 2. Capabilities: what the client may assume and must check

- The server MUST list every media model in `GET /models`, beside the chat model:
  ```json
  {"id": "<speech model>", "object": "model", "owned_by": "llamacpp",
   "architecture": {"input_modalities": ["text"], "output_modalities": ["audio"]},
   "media": {"endpoint": "audio/speech", "voices": ["..."], "default_voice": "...",
             "response_formats": ["mp3", "wav", "pcm"], "max_input_chars": 4096,
             "extra_params": ["dialect", "steps"], "dialects": ["..."]}}
  ```
  `architecture.output_modalities` is upstream llama.cpp's own field; `media.extra_params` follows OpenRouter's
  `allowed_passthrough_parameters`. For a video model `media` carries `endpoint: "videos"`, `default_size`,
  `max_seconds`, `default_fps`, `input_reference: true|false` and `extra_params`; for an image model
  `endpoint: "images/generations"`, `edits: true|false`, `max_n`, `max_images`, `output_formats`, `default_size`.
- `GET /props` → `media` (and `GET /media`) MAY stay as diagnostics. The client MUST NOT need them.
- **No local paths (D6, the owner, 2026-12-22).** Nothing the server answers (`/v1/models`, `/props`, `/media`,
  job objects, error messages, headers) may carry a file path, a folder, a cache or log location, or a temp file
  name: model files, their folders and the clip cache are private to the server. Clients get model ids only; the
  paths stay in the server's own log. Found 2026-12-22: `/props` and `/media` sent each model's `file` path.
- The server MUST accept `model` on every media endpoint. Omitted: the default model of that kind. Unknown: 400,
  `param: "model"`, with the valid names in the message (Q7). Aliases MAY be configured; a built-in list of
  OpenAI's model names is not standard, and stays behind a launcher option that is off by default (Q7).
- The client MAY assume only what OpenAI's reference promises. It SHOULD read `GET /models` once per session and
  take voices, formats and extras from `media` when present. It MUST work, on OpenAI's defaults, when `media` is
  absent.

## 3. Images

### `POST /images/generations` (JSON)

Request: `{"model", "prompt", "n": 1, "size": "1024x1024" | "auto", "output_format": "png"}`.
Extras (D2): `negative_prompt`, `steps`, `cfg_scale`, `seed`, `sampler`, `scheduler`.

Response:
```json
{"created": 1766400000, "data": [{"b64_json": "..."}], "output_format": "png", "size": "1024x1024"}
```

- Server MUST default to `b64_json`. OpenAI's current image models always answer `b64_json`; `response_format` is
  for retired models only. The server MAY keep `response_format: "url"` answering a `data:` URL.
- Server MUST 400 on a `size`, `n`, `output_format` or `background: "transparent"` it cannot make. It MAY ignore
  `quality`. Extra response fields (`timings`) are fine.
- Client MUST NOT send `response_format`. It MUST accept `b64_json` and `url` (http, https or `data:`).
- Client SHOULD send `quality` and `background` only when asked for.

### `POST /images/edits` (multipart)

Fields: `model`, `prompt`, `image` (one file) or `image[]` (several), `mask` (PNG; transparent pixels are changed),
`n`, `size`, plus the extras above and `strength`, all as strings. Response: as generations.

- OpenAI's reference now gives a JSON schema too (`images: [{"image_url" | "file_id"}]`, `mask: {...}`), while its
  example is multipart with `image[]`. Server MUST take multipart; it MAY take the JSON form with `data:` URLs.
- Server MUST 400 (`param: "image"`) when more pictures arrive than it uses. Client MUST send one picture as `image`
  and several as `image[]`, and SHOULD cap the count at `media.max_images`.

### Variations

Reported retired at OpenAI (410; not on its deprecations page on 2026-12-22, so unconfirmed). Server SHOULD NOT add it; the client does not call it.

## 4. Audio

### `POST /audio/speech` (JSON)

Request: `{"model", "input", "voice", "response_format": "mp3", "speed": 1, "instructions", "stream_format": "audio"}`.
OpenAI: `response_format` is `mp3` (default), `opus`, `aac`, `flac`, `wav`, `pcm`; `speed` 0.25 to 4;
`stream_format` `audio` (default) or `sse`; `input` at most 4096 characters; `voice` a name or `{"id"}`.
Extras (D2): `language` (a BCP 47 tag such as `ar-SA`) and `dialect` (the model's own code) for a Gulf-Arabic voice
model, `steps`, and other model options listed in
`media.extra_params`.

Response: the sound itself. OpenAI documents `application/octet-stream`; the server SHOULD send the real type
(`audio/mpeg`, `audio/wav`, `audio/pcm`).

- Server MUST write `wav` and `pcm`. To be standard it MUST also write `mp3` and use it when `response_format` is
  absent (Q4). It MUST 400 with `param: "response_format"` on a format it cannot write.
- Server MUST 400 on a `voice` the model lacks, on `speed` it cannot do, on `stream_format: "sse"` and on a voice
  object. It MAY ignore `instructions`. Mapping OpenAI's voice names to the default voice in silence is not
  standard (upstream llama.cpp does not map them) (Q7).
- Server SHOULD count `input` in characters, not bytes, and advertise the limit.
- Client MUST always send `response_format`, never relying on a default: the configured format if it is in
  `media.response_formats`, else the first of `mp3`, `flac`, `wav` that is; `mp3` when nothing is advertised.
- Client MUST send a voice: the configured one, else `media.default_voice`, else `alloy`.
- Client MUST decide the file's type from its bytes first, then `Content-Type`.
- Client SHOULD offer `speed`, `instructions`, `language` and `dialect` to the model only when the server advertises them.

### `POST /audio/transcriptions` (multipart)

Fields: `file`, `model`, `language` (ISO 639-1), `prompt`, `response_format: "json"`, `temperature`.
Response: `{"text": "..."}`. Other formats (`text`, `srt`, `vtt`, `verbose_json`) are MAY.

- Server MAY offer it. Without a model that hears, it MUST answer 501, not 404.
- Client MUST send `response_format: "json"` and read `text`.

### `POST /audio/translations`

Deprecated at OpenAI (shutdown 2027-02-26). Server SHOULD NOT add it. The client drops `translate` (Q9).

## 5. Videos (OpenAI's Videos API, frozen)

| Route | Level | Answer |
|---|---|---|
| `POST /videos` | MUST | 200, a job object, `status: "queued"` |
| `GET /videos/{id}` | MUST | the job object |
| `GET /videos/{id}/content?variant=video` | MUST | the MP4 (`video/mp4`); 400 or 404 while not `completed` |
| `DELETE /videos/{id}` | SHOULD | `{"id", "object": "video.deleted", "deleted": true}` |
| `GET /videos?limit&after&order` | SHOULD | `{"object": "list", "data": [...], "first_id", "last_id", "has_more"}` |
| `variant=thumbnail` (WebP), `spritesheet` (JPEG) | MAY | else 400, `param: "variant"` |
| remix, edits, extensions, characters | not offered | 404 |

Create request (JSON MUST; multipart with an uploaded `input_reference` file SHOULD, as OpenAI's guide uses it):
```json
{"model": "<video model>", "prompt": "...", "seconds": "4", "size": "1280x720",
 "input_reference": {"image_url": "data:image/png;base64,..."}}
```
- `seconds` is a **string** at OpenAI (`"4"`, `"8"`, `"12"`). Server MUST take a string, MAY take a number, and MAY
  allow other lengths.
- Extras (D2): `negative_prompt`, `fps`, `num_frames` (Q5), `steps`, `cfg_scale`, `seed`. `num_frames` wins over
  `seconds` when both are sent.
- `input_reference`: exactly one of `image_url` (URL or `data:` URL) or `file_id`. The owner's server takes
  `image_url` as a `data:` URL or the picture as a multipart file; `file_id`, a remote URL, or a picture the model
  rejects MUST 400 with `param: "input_reference"` (Q8). A server without image-to-video MUST 400 the same way.

Job object:
```json
{"id": "video_...", "object": "video", "model": "...", "status": "queued", "progress": 0,
 "created_at": 1766400000, "completed_at": null, "expires_at": null, "prompt": "...",
 "seconds": "5", "size": "768x512", "remixed_from_video_id": null, "error": null}
```
- `status` is `queued`, `in_progress`, `completed` or `failed`; `progress` an integer 0 to 100; `error` is
  `{"code", "message"}` when failed.
- `seconds` and `size` MUST say what was made, not what was asked. Vendor fields MAY be added: `fps`, `num_frames`,
  `seed`, `timings` (these replace the `X-Media-*` headers, which MAY stay on `/content`).
- **Predicted wait (extension, the owner, 2026-12-22).** While queued, loading or running, the job SHOULD carry
  `expected_seconds` (int, seconds until the clip is ready, refreshed on every GET), `expected_reason` (a short
  sentence, such as "1 job ahead (~70 s); loading the video model; 8 steps at ~2.1 s") and
  `expected_completed_at` (unix time); all three `null` once finished. Create and GET SHOULD send `Retry-After` of
  a quarter of `expected_seconds`, 2 to 30 s, and a 503's `Retry-After` SHOULD come from the queue ahead.
- Server MUST keep a finished video until a DELETE or until its cache is full (Q10: 16 videos or 1 GiB in RAM,
  oldest out, `expires_at` `null`, nothing kept across a restart; an evicted id is a 404). As an extension, a
  DELETE of a queued or running job SHOULD cancel it (OpenAI deletes only finished ones): a closed connection no
  longer cancels anything.
- **Is it MP4?** Yes: OpenAI's `variant=video` is "the MP4 video". The codecs are not documented. Server MUST send
  MP4 with H.264 (yuv420p, index first) and one sound track (Q3).

Client:
- MUST create with JSON, poll `GET /videos/{id}` (OpenAI's guide: every 10 to 20 s; 5 s is fine locally), and stop
  on `completed` or `failed`. It SHOULD also stop on `cancelled` and `expired`, which OpenRouter uses.
- SHOULD poll at a quarter of `expected_seconds` (2 to 30 s) when the server predicts one, and show the user the
  wait and its reason.
- MUST fetch `/content?variant=video` only after `completed`, and SHOULD DELETE the job after the download and on
  a cancelled tool call.
- MUST NOT assume the sound codec (section 7).

## 6. Where the server differs today

| # | Now | Standard | Change in `tools/server/` |
|---|---|---|---|
| S1 | No `/v1/videos`; `POST /v1/videos/generations` holds the connection and answers an AVI | Job API, section 5 | `server-media.cpp`: add `post_videos`, `get_video`, `get_video_content`, `delete_video`, `get_videos`; a job table with ids, progress (from the phase it already tracks) and expiry beside `submit_and_wait`; `server.cpp`: register the routes. Then retire `post_videos_generations` (Q11). |
| S2 | Video is AVI (MJPEG and PCM), `video/x-msvideo` | MP4, H.264 | An optional MP4 output, off by default (Q2 decided: both); AVI stays the default. The tree has no H.264 or MP3 encoder. |
| S3 | `parse_video_request` never reads `input_reference` or `image`: a start picture is dropped in silence; `model` is not read | 400, or image-to-video | `parse_video_request` |
| S4 | Speech writes `wav` or `pcm`, default `wav`; 400 on `mp3` | `mp3` written and default | `parse_speech_request`, `post_audio_speech`, an encoder beside `encode_s16` (Q2, Q4) |
| S5 | OpenAI's voice and model names map to the default in silence; with one speech model any `model` passes | 400 / 404, or configured aliases | `parse_speech_request` (`openai_voices`, `openai_models`) |
| S6 | `input` limit counts bytes (4096; a cloning model 1200) | Characters; limit advertised | `parse_speech_request`, `props_json` |
| S7 | `find_file` returns one upload and `req.files` is a map: several `image[]` parts become one, in silence | 400, or use them all | `post_images_edits`, `find_file` (and the map in `server-http.h`) |
| S8 | Image `model` is not read; `background`, `quality` are ignored | `model` checked; `background: "transparent"` → 400 | `parse_image_request` |
| S9 | Errors carry `code` (number), `message`, `type`; no `param` | D4 | the `error` lambda in `server_media::server_media`; the parsers throw with the field's name |
| S10 | No media model → 501 `not_supported_error`; queue full → 503 without `Retry-After` | Keep 501; add `Retry-After` | `submit_and_wait`, the `error` lambda |
| S11 | `GET /v1/models` lists the chat model only; media is in `/props` and `/media` | Section 2 | `server.cpp` (wrap `routes.get_models` as it wraps `get_props`), `props_json` as the source |
| S12 | Video `num` takes numbers only; multipart create is not parsed | Strings too, for multipart | `parse_video_request` |
| S13 | `/v1/audio/transcriptions` **is** registered (the chat model's own route; 501 unless it takes audio input). No `/audio/translations` (404) | Conforms; advertise it in `/models` | none in `server-media.cpp` |

Already standard: the image request and response, `b64_json` by default, the mask's transparent-pixel reading, the
speech body with the sound as the answer, `seconds` as a string or number, 400 on `speed` other than 1 and on
other `output_format`s.

## 7. Client changes

**Change**
- C1. `MediaApi.speech`: always send `response_format`, chosen as in section 4. This removes the guess from a
  400's wording.
- C2. `MediaApi`: read `GET /models` and keep each model's `media` object; `listModels` today keeps only ids.
- C3. `MediaApi.request`: parse the error JSON and pass `error.message`, `param` and the status to the model (D5), not the first 300 bytes.
- C4. `fork-media-convert.ts`: decide by **codecs, not the container**. `isPlayableVideo` passes every
  `video/mp4`, but the measurement says AAC and Opus play silently; a standard server's MP4 usually has AAC. Read
  the sound track's codec (the MP4 `stsd` box, or ffprobe) and, when it is not MP3 or FLAC, re-encode the sound
  only (`-c:v copy -c:a libmp3lame`).
- C5. `waitForVideo`: treat `expired` as final too; DELETE the job after the download and on abort.
- C6. `generate_speech`: offer `speed`, `instructions` and new `language` and `dialect` only when advertised; pass extras
  through as top-level fields. Likewise `generate_video` (`fps`, `num_frames`, `steps`, `cfg_scale`, `seed`) and
  `generate_image`.
- C7. `transcribe_audio`: drop `translate` (Q9).
- C8. The comment on `ffmpegPath` in `fork-media-generate-tools.ts` says WebM; the code makes MP4.

**Keep**
- JSON `POST /videos` with `seconds` as a string and `input_reference: {"image_url": "data:..."}`; polling;
  `/content?variant=video`. These match OpenAI's reference.
- Multipart edits with `image` or `image[]`; accepting `b64_json` and `url`; sniffing the bytes before trusting
  `Content-Type`; explicit `response_format: "json"` on transcriptions.
- **The MP4 conversion stays**, changed as in C4. It serves the webview, not one server: any standard server may
  send AAC, and other servers send WebM or MOV.

**Remove**
- The 404 → `POST /videos/generations` fallback (`generateVideoAtOnce`). The route exists in no surveyed API, it
  sends a non-standard `image` field the server drops, and a long clip outlives the 10-minute request timeout.
- The 400 → `wav` retry in `speech`; C1 replaces it.

Both fallbacks exist for one server that the owner also controls, so they are the one-off kind the owner does not
want. Order: land S1, S4 and S11 on the server first, then remove them in the same client release (Q11). Until
then they are the only way video and default speech work.

## 8. Questions for the owner (all decided)

- **Q1. Decided (2026-12-22): OpenAI's frozen Videos job API is the video target.** The alternatives were
  OpenRouter's live but different job shape, or a synchronous route.
- **Q2. Decided (2026-12-22): both.** The server MAY convert to MP4 (H.264) as an optional feature, off by default
  (an ffmpeg child process is the simplest way; LocalAI converts speech formats the same way). It is enabled on the
  owner's own setup. With it off, the server keeps answering AVI and WAV, so a client MUST be ready to convert:
  Arbor keeps its own conversion to MP4 and uses the server's MP4 as it comes when the server sends one. The
  server MUST say in `GET /v1/models` (the model's `media` object) which video formats it can send.
- **Q3. Decided (2026-12-22): MP3.** The server's optional MP4 carries H.264 video and MP3 sound: it plays with its
  sound in the VS Code webview with no client conversion, and it is valid MP4 for other players.
- **Q4. Decided (2026-12-22): mp3**, as OpenAI. With no `response_format` the server answers mp3, and it MUST be
  able to write mp3 (S4). wav and pcm stay available when asked for. Arbor names the format it wants anyway (C1).
- **Q5. Decided (2026-12-22): the recommended names.** `num_frames` (not `frames`), `steps` (not `step`), and
  `language` taking a BCP 47 tag such as `ar-SA`; `dialect` stays as the model's own code beside it.
- **Q6. Decided (2026-12-22): the numeric status**, as upstream llama.cpp (easy merges). Messages follow D5.
- **Q7. Decided (2026-12-22): strict.** An unknown model or voice gets a 400 with `param` (`model` or `voice`) and
  the list of valid names in the message (D5). The built-in mapping of OpenAI's names goes (S5). One launcher
  option, "accept OpenAI names", off by default, brings it back.
- **Q8. Decided (2026-12-22): implement `input_reference` now.** The video model already takes a first frame. Only
  a `data:` URL in `image_url`, or the picture as a multipart file, is accepted; `file_id` and a remote URL get a
  400 with `param: "input_reference"`, because the server never fetches anything. A picture the generation
  rejects is a 400 with the same `param`.
- **Q9. Decided (2026-12-22): drop `translate` from the client now.** The server has no `/audio/translations`.
- **Q10. Decided (2026-12-22) by the owner: a fixed cache, "if it is not full just keep them".** At most 16
  finished videos or 1 GiB, whichever comes first, held in RAM; the oldest goes out first. No time limit:
  `expires_at` is `null`. Nothing survives a restart. An evicted or unknown id gets a 404. Both limits are
  launcher options.
- **Q11. Decided (2026-12-22): both fallbacks go together.** Arbor removes the `/videos/generations` fallback and
  the `wav` retry in one client release, once the server's job API (S1), mp3 (S4) and `GET /v1/models` (S11) have
  landed. The server retires `/v1/videos/generations` in the same commit as the job API.
- **Encoders. Decided (2026-12-22).** mp3 is written by the server's own in-process encoder, so the default never
  needs ffmpeg. The optional MP4 (off by default) is the server's own muxer, with H.264 from an ffmpeg child
  process. With ffmpeg absent, `GET /v1/models` lists AVI as the only video format.

## 9. Sources (read 2026-12-22)

- OpenAI, Videos: <https://developers.openai.com/api/reference/resources/videos>,
  <https://developers.openai.com/api/reference/resources/videos/methods/create>,
  <https://developers.openai.com/api/docs/guides/video-generation>
- OpenAI, Images: <https://developers.openai.com/api/reference/resources/images>
- OpenAI, Audio: <https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create>,
  <https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create>,
  <https://developers.openai.com/api/reference/resources/audio/subresources/translations/methods/create>
- OpenAI, errors: <https://developers.openai.com/api/docs/guides/error-codes>
- OpenAI Python SDK, undocumented params (`extra_body`):
  <https://raw.githubusercontent.com/openai/openai-python/main/README.md>
- llama.cpp server README: <https://raw.githubusercontent.com/ggml-org/llama.cpp/master/tools/server/README.md>
- vLLM: <https://docs.vllm.ai/en/latest/serving/online_serving/openai_compatible_server/>,
  <https://docs.vllm.ai/en/latest/serving/online_serving/>
- LocalAI: <https://localai.io/docs/models/capabilities/audio/text-to-audio/>,
  <https://localai.io/docs/models/capabilities/vision/video-generation/>
- OpenRouter: <https://openrouter.ai/docs/api-reference/overview>,
  <https://openrouter.ai/docs/guides/overview/multimodal/video-generation>,
  <https://openrouter.ai/docs/guides/overview/multimodal/tts>

Conflicts inside the sources, reported as found:
- Video create is `application/json` in the reference, while the guide's examples are multipart (JSON "also
  accepted").
- Image edits has a JSON schema in the reference and a multipart `image[]` example.
- The video-extension `seconds` text lists 4 to 20, its enum only 4, 8, 12.
- The translations page says only `whisper-1` is accepted, while its model enum lists another.
- OpenAI's handling of unknown request fields is not documented.

## 10. Streaming progress (the owner, 2026-12-22)

The owner: "also add a feature for both server and arbor to stream the progress". Both sides use OpenAI's own
server-sent event shapes, so the client works with OpenAI too. Each event is `event: <type>` and `data: <JSON>`,
and the JSON's `type` repeats the event name.

| Kind | Client sends | Events | Final |
|---|---|---|---|
| Pictures | `stream: true`, `partial_images: 2` (JSON; multipart fields for edits) | `image_generation.partial_image` / `image_edit.partial_image` (`b64_json`, `partial_image_index`) | `image_generation.completed` / `image_edit.completed` (`b64_json`) |
| Speech | `stream_format: "sse"` | `speech.audio.delta` (`audio`: base64 of the requested format; the pieces join into the file) | `speech.audio.done` (`usage`) |
| Transcription | `stream: true` (multipart field) | `transcript.text.delta` (`delta`) | `transcript.text.done` (`text`) |
| Video (our extension) | `GET /videos/{id}/events` after create | the whole job object on every change, plus `phase` and, when there is one, `preview` (a data: URL or base64 of a picture) | the job with a final `status` |

- **Progress events (our extension).** Any kind MAY also send events carrying `phase`, `step`, `steps`, `percent`
  (0 to 100; a video job's `progress` is read the same way) and `expected_seconds`; the client shows them as a
  progress line. The client MUST ignore an event type it doesn't know.
- **The names our server sends** (its release of 2026-12-22): `image_generation.progress` / `image_edit.progress`
  (phase loading, waiting, sampling, decoding or finishing; step, steps, percent, expected_seconds; partial previews
  256 px), `transcript.progress`, and for a video `video.<status>`, each carrying the whole job. Closing a picture,
  speech or transcription stream cancels the job; closing a video's events never does.
- **Errors.** An `error` event (`{"error": {"message"}}`, or a flat `message`) ends the stream; the client passes its
  message on.
- **Fallbacks.** A server without streaming MUST keep working: one that answers plainly (not `text/event-stream`) is
  read as before; one that refuses a streaming field with a 400 naming it (`param` `stream`, `partial_images` or
  `stream_format`) gets the same request without the streaming fields. A video whose `/events` answers 404, 405 or
  501 (OpenAI, an older server), or whose stream ends before a final status, is polled at the server's pace
  (section 5).
- **The client (Arbor).** Partial pictures and video frames show in the tool's chat row as a preview with the latest
  progress line, until the files arrive; speech pieces join into the saved file (not played before the end);
  transcribed text shows as it is heard.
