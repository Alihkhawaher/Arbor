import { describe, expect, it } from "vitest";
import {
	extractClineFreeModelLimitResetTime,
	isClineFreeModelLimitMessage,
} from "./errors";

describe("Cline free model limit messages", () => {
	const message =
		"Daily free limit reached on model deepseek/deepseek-v4-flash. Try again in 23h 59m";

	it("detects the message in an HTTP error", () => {
		const error = `Error: Error 429: ${message}`;
		expect(isClineFreeModelLimitMessage(error)).toBe(true);
		expect(extractClineFreeModelLimitResetTime(error)).toBe("23h 59m");
	});

	it("does not match unrelated daily limits", () => {
		expect(
			isClineFreeModelLimitMessage(
				"Your daily spend limit has been reached. Try again in 23h 59m",
			),
		).toBe(false);
	});
});
