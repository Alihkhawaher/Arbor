import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Hoist the spy so vi.mock's factory can reference it without TDZ errors.
const hoisted = vi.hoisted(() => ({
	captureExtensionActivated: vi.fn(),
	identifyAccount: vi.fn(),
	getCliTelemetryService: vi.fn(() => undefined),
}));

vi.mock("@cline/core", () => ({
	captureExtensionActivated: hoisted.captureExtensionActivated,
	identifyAccount: hoisted.identifyAccount,
	// CLI telemetry singleton path normally pulls in
	// `createConfiguredTelemetryHandle` and `createClineTelemetryServiceConfig`;
	// stub them so the test never spins up a real OpenTelemetry provider.
	createClineTelemetryServiceConfig: vi.fn(() => ({})),
	createConfiguredTelemetryHandle: vi.fn(() => ({
		telemetry: undefined,
		provider: undefined,
		flush: vi.fn(),
		dispose: vi.fn(),
	})),
	registerDisposable: vi.fn(),
	TelemetryLoggerSink: class {},
}));

vi.mock("./telemetry", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./telemetry")>();
	return {
		...actual,
		getCliTelemetryService: hoisted.getCliTelemetryService,
	};
});

import {
	captureCliExtensionActivated,
	identifyTelemetryAccount,
} from "./telemetry";
import { resetCliExtensionActivationForTests } from "./telemetry.test-helpers";

describe("captureCliExtensionActivated", () => {
	beforeEach(() => {
		hoisted.captureExtensionActivated.mockClear();
		hoisted.identifyAccount.mockClear();
		hoisted.getCliTelemetryService.mockClear();
		resetCliExtensionActivationForTests();
	});

	afterEach(() => {
		resetCliExtensionActivationForTests();
	});

	test("emits user.extension_activated on first call via core helper", () => {
		captureCliExtensionActivated();
		expect(hoisted.captureExtensionActivated).toHaveBeenCalledTimes(1);
	});

	test("memoizes emission across subsequent calls", () => {
		captureCliExtensionActivated();
		captureCliExtensionActivated();
		captureCliExtensionActivated();
		expect(hoisted.captureExtensionActivated).toHaveBeenCalledTimes(1);
	});
});

describe("identifyTelemetryAccount", () => {
	beforeEach(() => {
		hoisted.identifyAccount.mockClear();
		hoisted.getCliTelemetryService.mockClear();
	});

	test("forwards account context to core identifyAccount on the CLI telemetry service", () => {
		const account = {
			id: "user-2",
			provider: "openai-codex",
		};
		identifyTelemetryAccount(account);
		expect(hoisted.identifyAccount).toHaveBeenCalledWith(undefined, account);
	});
});
