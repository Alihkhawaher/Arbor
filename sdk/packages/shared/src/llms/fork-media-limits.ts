/**
 * Fork: what a model's server says it takes (`media_limits` in its model list), and the media budget that follows.
 *
 * {
 *   "max_request_bytes": 268435456,            the whole request: text, pictures as base64, earlier pictures too
 *   "gateway_max_request_bytes": 268435456,    the same for a gateway in front of the server
 *   "sources": ["base64"],
 *   "vision": { "supported_media_types": ["image/png"], "max_prompt_image_size": 201326592, "max_image_tokens": 4096 },
 *   "video": { "max_content_size_bytes": { "value": 201326592, "unit": "byte" }, "frames_per_second": 2,
 *              "max_frames": 600, "full_rate_seconds": 300 },
 *   "audio": { "max_content_size_bytes": { "value": 201326592, "unit": "byte" } }
 * }
 *
 * Every field may be missing or odd; then our own default stays. File sizes are before base64.
 */

import {
	DEFAULT_MAX_TOTAL_MEDIA_BYTES,
	imageBase64LengthForDecodedBytes,
	type MediaBudgetOptions,
} from "./media";

export interface ModelMediaLimits {
	/** The largest request the model's own server takes. */
	maxRequestBytes?: number;
	/** The largest request a gateway in front of it takes. */
	gatewayMaxRequestBytes?: number;
	image?: { mediaTypes?: string[]; maxBytes?: number; maxTokens?: number };
	video?: { maxBytes?: number; framesPerSecond?: number; maxFrames?: number };
	audio?: { maxBytes?: number };
}

/** What a session sends video and sound as, when its model takes them. */
export const VIDEO_MEDIA_TYPE = "video/mp4";
export const AUDIO_MEDIA_TYPE = "audio/mpeg";

/** Kept free in a request for its text: the chat's text (6 MB at most, more as JSON), the prompt and the tools. */
const ROOM_FOR_TEXT_BYTES = 14_000_000;
/** A request is one string, and JavaScript's longest is about 512 MB. */
const MAX_REQUEST_BYTES = 400_000_000;

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Fields)
		: undefined;
}

function positive(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? value
		: undefined;
}

function fileBytes(value: unknown): number | undefined {
	const size = fields(value);
	return size && (size.unit === undefined || size.unit === "byte")
		? positive(size.value)
		: undefined;
}

/** Leaves out what is undefined; nothing left is undefined. */
function known<T extends object>(value: T): T | undefined {
	const entries = Object.entries(value).filter(([, v]) => v !== undefined);
	return entries.length > 0 ? (Object.fromEntries(entries) as T) : undefined;
}

export function parseMediaLimits(value: unknown): ModelMediaLimits | undefined {
	const told = fields(value);
	if (!told) {
		return undefined;
	}
	const vision = fields(told.vision);
	const types = Array.isArray(vision?.supported_media_types)
		? vision.supported_media_types.filter(
				(type): type is string => typeof type === "string",
			)
		: [];
	// Video and sound are only ever sent as base64.
	const base64 =
		!Array.isArray(told.sources) || told.sources.includes("base64");
	const video = base64 ? fields(told.video) : undefined;
	const audio = base64 ? fields(told.audio) : undefined;
	return known<ModelMediaLimits>({
		maxRequestBytes: positive(told.max_request_bytes),
		gatewayMaxRequestBytes: positive(told.gateway_max_request_bytes),
		image:
			vision &&
			known({
				mediaTypes: types.length > 0 ? types : undefined,
				maxBytes: positive(vision.max_prompt_image_size),
				maxTokens: positive(vision.max_image_tokens),
			}),
		// Their being there says the model takes them.
		video: video && {
			...known({
				maxBytes: fileBytes(video.max_content_size_bytes),
				framesPerSecond: positive(video.frames_per_second),
				maxFrames: positive(video.max_frames),
			}),
		},
		audio: audio && {
			...known({ maxBytes: fileBytes(audio.max_content_size_bytes) }),
		},
	});
}

/** The media budget of a request to a model with these limits; undefined: the defaults. */
export function mediaBudgetFromLimits(
	limits: ModelMediaLimits | undefined,
): MediaBudgetOptions | undefined {
	if (!limits) {
		return undefined;
	}
	const ofRequest = (bytes: number): number => {
		const request = Math.min(bytes, MAX_REQUEST_BYTES);
		return Math.floor(request - Math.min(ROOM_FOR_TEXT_BYTES, request / 4));
	};
	// A gateway's size doesn't say what the server behind it takes, so without the server's own our default stays.
	const total = Math.min(
		limits.maxRequestBytes === undefined
			? DEFAULT_MAX_TOTAL_MEDIA_BYTES
			: ofRequest(limits.maxRequestBytes),
		limits.gatewayMaxRequestBytes === undefined
			? Number.POSITIVE_INFINITY
			: ofRequest(limits.gatewayMaxRequestBytes),
	);
	const image = limits.image?.maxBytes;
	const extra = [
		...(limits.video ? [VIDEO_MEDIA_TYPE] : []),
		...(limits.audio ? [AUDIO_MEDIA_TYPE] : []),
	];
	return known<MediaBudgetOptions>({
		maxTotalMediaBytes: total,
		maxImageEncodedBytes:
			image && Math.min(imageBase64LengthForDecodedBytes(image), total),
		maxImageDecodedBytes: image,
		imageMediaTypes: limits.image?.mediaTypes,
		extraMediaTypes: extra.length > 0 ? extra : undefined,
	});
}
