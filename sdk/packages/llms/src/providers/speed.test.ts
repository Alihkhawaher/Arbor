import { describe, expect, it } from "vitest";
import { readTimings, SpeedMeter, timingsExtractor } from "./speed";

describe("the speed of an answer", () => {
	it("takes the server's own numbers, the last ones it sent", () => {
		const extractor = timingsExtractor.createStreamExtractor();
		extractor.processChunk({
			timings: { prompt_per_second: 550, predicted_per_second: 30 },
		});
		extractor.processChunk({ choices: [] });
		extractor.processChunk({
			timings: { prompt_per_second: 555.5, predicted_per_second: 33.5 },
		});
		const providerMetadata = extractor.buildMetadata();
		expect(providerMetadata).toEqual({ timings: { read: 555.5, write: 33.5 } });

		const meter = new SpeedMeter(() => 0);
		meter.see({ type: "finish-step", providerMetadata });
		expect(meter.speed({ inputTokens: 1000, outputTokens: 9 })).toEqual({
			read: 555.5,
			write: 33.5,
		});
	});

	it("finds none where there are none", () => {
		expect(readTimings(null)).toBeUndefined();
		expect(readTimings("text")).toBeUndefined();
		expect(readTimings({ choices: [] })).toBeUndefined();
		expect(
			readTimings({ timings: { prompt_per_second: null } }),
		).toBeUndefined();
		expect(
			timingsExtractor.createStreamExtractor().buildMetadata(),
		).toBeUndefined();
	});

	it("measures them itself otherwise, without what was cached", () => {
		let now = 0;
		const meter = new SpeedMeter(() => now);
		meter.see({ type: "start-step" });
		now = 2000;
		meter.see({ type: "reasoning-delta" });
		now = 4000;
		meter.see({ type: "text-delta" });
		now = 9000;
		meter.see({ type: "finish-step" });
		expect(
			meter.speed({
				inputTokens: 1000,
				cacheReadTokens: 400,
				outputTokens: 81,
				reasoningTokenCount: 20,
			}),
		).toEqual({ read: 300, write: 50, measured: true });
	});

	it("says nothing about an answer that came at once, or of several steps", () => {
		let now = 0;
		const atOnce = new SpeedMeter(() => now);
		now = 10;
		atOnce.see({ type: "text-delta" });
		expect(
			atOnce.speed({ inputTokens: 1000, outputTokens: 100 }),
		).toBeUndefined();

		now = 0;
		const steps = new SpeedMeter(() => now);
		for (const at of [1000, 5000]) {
			steps.see({ type: "start-step" });
			now = at;
			steps.see({ type: "text-delta" });
		}
		expect(
			steps.speed({ inputTokens: 1000, outputTokens: 100 }),
		).toBeUndefined();
	});
});
