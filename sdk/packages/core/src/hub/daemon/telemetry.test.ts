import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockFlush,
	mockDispose,
	mockTelemetryService,
	mockCreateConfiguredTelemetryHandle,
} = vi.hoisted(() => {
	const telemetry = { capture: vi.fn() };
	const mockFlush = vi.fn(async () => undefined);
	const mockDispose = vi.fn(async () => undefined);
	return {
		mockFlush,
		mockDispose,
		mockTelemetryService: telemetry,
		mockCreateConfiguredTelemetryHandle: vi.fn(() => ({
			telemetry,
			flush: mockFlush,
			dispose: mockDispose,
		})),
	};
});

vi.mock("../../services/telemetry/OpenTelemetryProvider", () => ({
	createConfiguredTelemetryHandle: mockCreateConfiguredTelemetryHandle,
}));

import {
	createHubDaemonTelemetry,
	hubDaemonResourceAttributes,
} from "./telemetry";

describe("createHubDaemonTelemetry", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		mockFlush.mockClear();
		mockFlush.mockImplementation(async () => undefined);
		mockDispose.mockClear();
		mockCreateConfiguredTelemetryHandle.mockClear();
	});

	it("carries a daemon-distinct trace resource identity", () => {
		const daemonTelemetry = createHubDaemonTelemetry();
		expect(daemonTelemetry.telemetry).toBe(mockTelemetryService);
		// The daemon ships in the same binary as the CLI; without its own
		// service name, daemon-emitted spans would be indistinguishable from
		// CLI-local ones.
		expect(mockCreateConfiguredTelemetryHandle).toHaveBeenCalledWith(
			expect.objectContaining({
				metadata: expect.objectContaining({
					cline_type: "hub",
					platform: "cline-hub-daemon",
				}),
				serviceName: "cline-hub-daemon",
				serviceVersion: expect.any(String),
			}),
		);
	});

	it("publishes who launched the daemon as resource attributes", () => {
		vi.stubEnv("CLINE_HUB_LAUNCHER_CLIENT", "cline-desktop");
		vi.stubEnv("CLINE_HUB_LAUNCHER_VERSION", "0.0.46");
		vi.stubEnv("CLINE_HUB_LAUNCHER_TRANSPORT", "local");
		try {
			const daemonTelemetry = createHubDaemonTelemetry();
			expect(daemonTelemetry.launcher).toEqual({
				client: "cline-desktop",
				version: "0.0.46",
				transport: "local",
			});
			// A desktop session hosted by a CLI-started hub (or the reverse)
			// is only attributable through the daemon's resource, since the
			// span's clientName describes the session's client, not the host.
			// Claimed, not read: hosted sessions must not inherit the stamp.
			expect(process.env.CLINE_HUB_LAUNCHER_CLIENT).toBeUndefined();
			expect(process.env.CLINE_HUB_LAUNCHER_VERSION).toBeUndefined();
			expect(process.env.CLINE_HUB_LAUNCHER_TRANSPORT).toBeUndefined();
			expect(mockCreateConfiguredTelemetryHandle).toHaveBeenCalledWith(
				expect.objectContaining({
					resourceAttributes: expect.objectContaining({
						"cline.hub.launcher.client": "cline-desktop",
						"cline.hub.launcher.version": "0.0.46",
						"cline.hub.launcher.transport": "local",
						"cline.hub.build_id": expect.any(String),
						"cline.hub.runtime": expect.any(String),
					}),
				}),
			);
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("flushes and disposes the handle on dispose", async () => {
		const daemonTelemetry = createHubDaemonTelemetry();
		await daemonTelemetry.dispose();
		expect(mockFlush).toHaveBeenCalledTimes(1);
		expect(mockDispose).toHaveBeenCalledTimes(1);
	});

	it("does not let a hung exporter block dispose past the deadline", async () => {
		mockFlush.mockImplementation(() => new Promise<undefined>(() => undefined));
		const daemonTelemetry = createHubDaemonTelemetry();
		const disposed = daemonTelemetry.dispose();
		await vi.advanceTimersByTimeAsync(5_000);
		await expect(disposed).resolves.toBeUndefined();
	});
});

describe("hubDaemonResourceAttributes", () => {
	it("falls back to unknown launcher fields and strips the executable path", () => {
		expect(
			hubDaemonResourceAttributes(undefined, {
				buildId: "build-1",
				execPath: "C:\\Program Files\\Cline\\cline-cli.exe",
			}),
		).toEqual({
			"cline.hub.build_id": "build-1",
			"cline.hub.runtime": "cline-cli",
			"cline.hub.launcher.client": "unknown",
			"cline.hub.launcher.version": "unknown",
			"cline.hub.launcher.transport": "local",
		});
		expect(
			hubDaemonResourceAttributes(
				{ client: "cline-cli", version: "3.0.72", transport: "ssh" },
				{ buildId: "build-2", execPath: "/home/dev/.cline/remote/cline" },
			),
		).toMatchObject({
			"cline.hub.runtime": "cline",
			"cline.hub.launcher.client": "cline-cli",
			"cline.hub.launcher.version": "3.0.72",
			"cline.hub.launcher.transport": "ssh",
		});
	});
});
