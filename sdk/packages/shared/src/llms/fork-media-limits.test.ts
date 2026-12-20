// Fork: the limits a model's server reports, read without guessing, and the budget they give.
import { describe, expect, it } from "vitest";
import { mediaBudgetFromLimits, parseMediaLimits } from "./fork-media-limits";
import {
	createMediaBudgetState,
	DEFAULT_MAX_TOTAL_MEDIA_BYTES,
	validateAndReserveImageMedia,
} from "./media";

const MB = 1024 * 1024;
const TOLD = {
	max_request_bytes: 256 * MB,
	gateway_max_request_bytes: 256 * MB,
	sources: ["base64"],
	vision: {
		supported_media_types: ["image/png", "image/jpeg"],
		max_prompt_image_size: 192 * MB,
		max_image_tokens: 4096,
	},
	video: {
		max_content_size_bytes: { value: 192 * MB, unit: "byte" },
		frames_per_second: 2.0,
		max_frames: 600,
		full_rate_seconds: 300,
	},
	audio: { max_content_size_bytes: { value: 192 * MB, unit: "byte" } },
};
const budgetOf = (value: unknown) =>
	mediaBudgetFromLimits(parseMediaLimits(value));

describe("parseMediaLimits", () => {
	it("reads what a server reports", () => {
		expect(parseMediaLimits(TOLD)).toEqual({
			maxRequestBytes: 256 * MB,
			gatewayMaxRequestBytes: 256 * MB,
			image: {
				mediaTypes: ["image/png", "image/jpeg"],
				maxBytes: 192 * MB,
				maxTokens: 4096,
			},
			video: { maxBytes: 192 * MB, framesPerSecond: 2, maxFrames: 600 },
			audio: { maxBytes: 192 * MB },
		});
	});

	it("takes nothing from a server that says nothing, or something odd", () => {
		for (const odd of [undefined, null, "big", 5, [], {}]) {
			expect(parseMediaLimits(odd)).toBeUndefined();
		}
		expect(
			parseMediaLimits({
				max_request_bytes: "256 MB",
				gateway_max_request_bytes: -1,
				vision: { supported_media_types: "png", max_prompt_image_size: null },
				audio: 7,
			}),
		).toBeUndefined();
	});

	it("keeps a video whose size it can't read, and leaves it out when it can't be sent as base64", () => {
		const video = { max_content_size_bytes: { value: 5, unit: "minute" } };
		expect(parseMediaLimits({ video })).toEqual({ video: {} });
		expect(parseMediaLimits({ video, sources: ["file"] })).toBeUndefined();
	});
});

describe("mediaBudgetFromLimits", () => {
	it("leaves room for the text, and takes the smaller of the two request sizes", () => {
		const total = 256 * MB - 14_000_000;
		expect(budgetOf(TOLD)).toMatchObject({
			maxTotalMediaBytes: total,
			maxImageEncodedBytes: total,
			maxImageDecodedBytes: 192 * MB,
			extraMediaTypes: ["video/mp4", "audio/mpeg"],
		});
		expect(
			budgetOf({ ...TOLD, gateway_max_request_bytes: 8 * MB })
				?.maxTotalMediaBytes,
		).toBe(6 * MB);
		expect(
			budgetOf({ ...TOLD, max_request_bytes: 4 * MB })?.maxTotalMediaBytes,
		).toBe(3 * MB);
	});

	it("keeps the default when only a gateway reports its size, unless that is smaller", () => {
		expect(budgetOf({ gateway_max_request_bytes: 256 * MB })).toEqual({
			maxTotalMediaBytes: DEFAULT_MAX_TOTAL_MEDIA_BYTES,
		});
		expect(budgetOf({ gateway_max_request_bytes: 20 * MB })).toEqual({
			maxTotalMediaBytes: 15 * MB,
		});
	});

	it("never goes past what one string can hold", () => {
		const budget = budgetOf({ max_request_bytes: 2047 * MB });
		expect(budget?.maxTotalMediaBytes).toBeLessThan(400_000_000);
	});

	it("gives nothing without limits", () => {
		expect(mediaBudgetFromLimits(undefined)).toBeUndefined();
	});
});

describe("a budget state with the model's limits", () => {
	const callers = { maxImageEncodedBytes: 8, maxImageDecodedBytes: 8 };
	const check = (type: string, length: number, told?: unknown) =>
		validateAndReserveImageMedia(
			type,
			"A".repeat(length),
			callers,
			createMediaBudgetState(told ? budgetOf(told) : undefined),
		).ok;

	it("replaces a caller's limits with the model's", () => {
		expect(check("image/png", 400)).toBe(false);
		expect(check("image/png", 400, TOLD)).toBe(true);
		expect(
			check("image/png", 400, { vision: { max_prompt_image_size: 200 } }),
		).toBe(false);
	});

	it("takes only picture types the model takes, and video and sound only where it does", () => {
		expect(check("image/webp", 8)).toBe(true);
		expect(check("image/webp", 8, TOLD)).toBe(false);
		expect(check("video/mp4", 8)).toBe(false);
		expect(check("video/mp4", 400, TOLD)).toBe(true);
		expect(check("audio/mpeg", 400, { video: {} })).toBe(false);
		expect(check("video/mp4", 400, { video: {}, max_request_bytes: 400 })).toBe(
			false,
		);
	});
});
