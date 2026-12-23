import { describe, expect, it } from "vitest";
import { resolveOAuthWaitKeyAction } from "./provider-picker-helpers";

describe("resolveOAuthWaitKeyAction", () => {
	it("cancels on any unmodified key so users are never stuck waiting on a browser flow", () => {
		for (const name of ["escape", "q", "k", "return", "space", "up", "x"]) {
			expect(resolveOAuthWaitKeyAction({ name })).toBe("cancel");
		}
	});

	it("ignores modifier-held keys so holding Cmd/Ctrl to click the auth link never cancels", () => {
		expect(resolveOAuthWaitKeyAction({ name: "k", ctrl: true })).toBe("ignore");
		expect(resolveOAuthWaitKeyAction({ name: "c", ctrl: true })).toBe("ignore");
		expect(resolveOAuthWaitKeyAction({ name: "x", meta: true })).toBe("ignore");
		expect(resolveOAuthWaitKeyAction({ name: "x", super: true })).toBe(
			"ignore",
		);
		// A bare modifier press (empty name) is ignored, not a cancel.
		expect(resolveOAuthWaitKeyAction({ name: "" })).toBe("ignore");
	});
});
