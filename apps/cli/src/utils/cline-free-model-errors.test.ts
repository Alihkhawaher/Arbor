import { describe, expect, it } from "vitest";
import {
	formatCliErrorMessage,
	getCliClineFreeModelLimitMessage,
	isClineFreeModelLimitErrorMessage,
	isClineFreePromotionEndedErrorMessage,
} from "./cline-free-model-errors";

describe("cline-free-model-errors", () => {
	it("recognizes and formats daily free model limits without usage-billing guidance", () => {
		const raw =
			"Error: Error 429: Daily free limit reached on model deepseek/deepseek-v4-flash. Try again in 23h 59m";

		expect(isClineFreeModelLimitErrorMessage(raw)).toBe(true);
		expect(isClineFreeModelLimitErrorMessage(new Error(raw))).toBe(true);
		expect(formatCliErrorMessage(new Error(raw))).toBe(
			getCliClineFreeModelLimitMessage(raw),
		);
		expect(formatCliErrorMessage(new Error(raw))).not.toContain("Error 429");
		expect(formatCliErrorMessage(new Error(raw))).toContain(
			"Try again in 23h 59m",
		);
		expect(formatCliErrorMessage(new Error(raw))).toContain(
			"select another model",
		);
		expect(
			isClineFreeModelLimitErrorMessage(getCliClineFreeModelLimitMessage(raw)),
		).toBe(true);
	});

	it("formats model-not-found errors for removed free models", () => {
		const raw = new Error("Error 404: model not found");

		expect(
			formatCliErrorMessage(raw, { modelId: "cline-free/retired-model" }),
		).toContain("Free model promotion ended");
		expect(
			isClineFreePromotionEndedErrorMessage(
				formatCliErrorMessage(raw, { modelId: "cline-free/retired-model" }),
			),
		).toBe(true);
		expect(
			formatCliErrorMessage(raw, { modelId: "vendor/retired-model" }),
		).toBe(raw.message);
	});
});
