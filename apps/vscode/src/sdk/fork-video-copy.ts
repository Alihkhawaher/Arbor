/**
 * Fork: the small copy of a video that goes to a model that watches videos.
 *
 * The model looks at a few pictures a second, of a size its context has room for, so a copy with just those loses
 * little and a long film still fits in a request.
 */

export interface VideoCopyPlan {
	width: number
	height: number
	/** Pictures a second in the copy. */
	rate: number
	/** How many of them the model looks at. */
	frames: number
}

/** One token of a picture covers at least this many pixels (28 x 28). */
const PIXELS_PER_TOKEN = 784
const MAX_VIDEO_TOKENS = 32_000
const UNKNOWN_CONTEXT = 128_000
const MIN_PIXELS = 256 * 192
const MAX_PIXELS = 1024 * 576
const DEFAULT_RATE = 2

/** Encoders want even sides. */
function even(side: number): number {
	return Math.max(2, 2 * Math.round(side / 2))
}

export function planVideoCopy(
	video: { width: number; height: number; seconds: number },
	limits: { framesPerSecond?: number; maxFrames?: number },
	contextWindow: number | undefined,
): VideoCopyPlan {
	const fullRate = limits.framesPerSecond ?? DEFAULT_RATE
	const frames = Math.max(1, Math.min(Math.ceil(video.seconds * fullRate), limits.maxFrames ?? Number.POSITIVE_INFINITY))
	// A longer video is looked at less often; twice as many pictures as that leaves the server a choice near each time.
	const rate = Math.min(fullRate, (2 * frames) / video.seconds)
	const tokens = Math.min(MAX_VIDEO_TOKENS, (contextWindow ?? UNKNOWN_CONTEXT) / 4)
	const pixels = Math.min(
		Math.max(MIN_PIXELS, Math.min(MAX_PIXELS, (tokens / frames) * PIXELS_PER_TOKEN)),
		video.width * video.height,
	)
	const scale = Math.sqrt(pixels / (video.width * video.height))
	return { width: even(video.width * scale), height: even(video.height * scale), rate, frames }
}

/** The same copy with fewer pixels, for one that came out too large. */
export function smaller(plan: VideoCopyPlan): VideoCopyPlan {
	return { ...plan, width: even(plan.width * 0.7), height: even(plan.height * 0.7) }
}
