import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockGetLastUsedProviderSettings,
	mockGetProviderSettings,
	mockResolveSystemPrompt,
	mockGetProviderCollection,
	mockGetBooleanFlagEnabled,
} = vi.hoisted(() => ({
	mockGetLastUsedProviderSettings: vi.fn(),
	mockGetProviderSettings: vi.fn(),
	mockResolveSystemPrompt: vi.fn(),
	mockGetProviderCollection: vi.fn(),
	mockGetBooleanFlagEnabled: vi.fn(),
}));

vi.mock("@cline/core", async () => {
	const actual =
		await vi.importActual<typeof import("@cline/core")>("@cline/core");
	return {
		...actual,
		ProviderSettingsManager: class {
			getLastUsedProviderSettings(options?: unknown) {
				return mockGetLastUsedProviderSettings(options);
			}

			getProviderSettings(providerId: string) {
				return mockGetProviderSettings(providerId);
			}
		},
		CoreSessionService: class {},
		SqliteSessionStore: class {},
		Llms: {
			...actual.Llms,
			getProviderCollection: mockGetProviderCollection,
		},
	};
});

vi.mock("../runtime/prompt", () => ({
	resolveSystemPrompt: mockResolveSystemPrompt,
}));

vi.mock("../utils/helpers", () => ({
	resolveWorkspaceRoot: vi.fn((cwd: string) => cwd),
}));

vi.mock("../commands/auth", async () => {
	const actual =
		await vi.importActual<typeof import("../commands/auth")>(
			"../commands/auth",
		);
	return {
		...actual,
		ensureOAuthProviderApiKey: vi.fn(),
	};
});

import {
	buildConnectorStartRequest,
	isReusableConnectorSession,
} from "./session-runtime";

describe("buildConnectorStartRequest", () => {
	beforeEach(() => {
		mockGetBooleanFlagEnabled.mockReturnValue(false);
	});

	afterEach(() => {
		vi.clearAllMocks();
		delete process.env.OPENROUTER_API_KEY;
	});

	it("falls back to provider env vars when persisted settings have no api key", async () => {
		mockGetLastUsedProviderSettings.mockReturnValue({ provider: "openrouter" });
		mockGetProviderSettings.mockReturnValue({
			provider: "openrouter",
			model: "anthropic/claude-sonnet-4.6",
		});
		mockGetProviderCollection.mockReturnValue({
			provider: { env: ["OPENROUTER_API_KEY"] },
		});
		mockResolveSystemPrompt.mockResolvedValue("system");
		process.env.OPENROUTER_API_KEY = "env-openrouter-key";

		const request = await buildConnectorStartRequest({
			options: {
				cwd: "/tmp/work",
				mode: "act",
				enableTools: false,
			},
			io: { writeln: vi.fn(), writeErr: vi.fn() },
			loggerConfig: { enabled: false, level: "info", destination: "stdout" },
			systemRules: "Rules",
		});

		expect(request.provider).toBe("openrouter");
		expect(request.apiKey).toBe("env-openrouter-key");
		expect(request.model).toBe("anthropic/claude-sonnet-4.6");
		expect(mockGetLastUsedProviderSettings).toHaveBeenCalled();
	});

	it("uses auth material resolved by provider settings manager", async () => {
		mockGetLastUsedProviderSettings.mockReturnValue({
			provider: "openai-codex",
		});
		mockGetProviderSettings.mockReturnValue({
			provider: "openai-codex",
			auth: { accessToken: "resolved-token" },
		});
		mockGetProviderCollection.mockReturnValue({
			provider: { env: [] },
		});
		mockResolveSystemPrompt.mockResolvedValue("system");

		const request = await buildConnectorStartRequest({
			options: {
				cwd: "/tmp/work",
				mode: "act",
				enableTools: false,
			},
			io: { writeln: vi.fn(), writeErr: vi.fn() },
			loggerConfig: { enabled: false, level: "info", destination: "stdout" },
			systemRules: "Rules",
			defaultModel: "gpt-5.3-codex",
		});

		expect(request.provider).toBe("openai-codex");
		expect(request.apiKey).toBe("resolved-token");
		expect(request.model).toBe("gpt-5.3-codex");
	});

	it.each([
		[{ provider: "cline-pass" }, "ClinePass is no longer available"],
		[
			{ provider: "cline", auth: { accessToken: "workos:old-token" } },
			"Arbor no longer signs in to Cline",
		],
	])("refuses to start a connector on %o", async (settings, message) => {
		mockGetLastUsedProviderSettings.mockReturnValue(settings);
		mockGetProviderSettings.mockReturnValue(settings);
		vi.stubEnv("CLINE_API_KEY", "");

		await expect(
			buildConnectorStartRequest({
				options: { cwd: "/tmp/work", mode: "act", enableTools: false },
				io: { writeln: vi.fn(), writeErr: vi.fn() },
				loggerConfig: { enabled: false, level: "info", destination: "stdout" },
				systemRules: "Rules",
			}),
		).rejects.toThrow(message);
		vi.unstubAllEnvs();
	});

	it("falls back to the provider's declared default, skipping the placeholder", async () => {
		const build = (defaultModelId: string) => {
			mockGetLastUsedProviderSettings.mockReturnValue({ provider: "deepseek" });
			mockGetProviderSettings.mockReturnValue({
				provider: "deepseek",
				apiKey: "ds-key",
			});
			mockGetProviderCollection.mockReturnValue({
				provider: { env: [], defaultModelId },
			});
			mockResolveSystemPrompt.mockResolvedValue("system");
			return buildConnectorStartRequest({
				options: { cwd: "/tmp/work", mode: "act", enableTools: false },
				io: { writeln: vi.fn(), writeErr: vi.fn() },
				loggerConfig: { enabled: false, level: "info", destination: "stdout" },
				systemRules: "Rules",
			});
		};

		await expect(build("deepseek-v4-flash")).resolves.toMatchObject({
			model: "deepseek-v4-flash",
		});
		await expect(build("default")).resolves.toMatchObject({
			model: "anthropic/claude-sonnet-5.5",
		});
	});

	it("uses auth material resolved by provider settings manager", async () => {
		mockGetLastUsedProviderSettings.mockReturnValue({
			provider: "openai-codex",
		});
		mockGetProviderSettings.mockReturnValue({
			provider: "openai-codex",
			auth: { accessToken: "resolved-token" },
		});
		mockGetProviderCollection.mockReturnValue({
			provider: { env: [] },
		});
		mockResolveSystemPrompt.mockResolvedValue("system");

		const request = await buildConnectorStartRequest({
			options: {
				cwd: "/tmp/work",
				mode: "act",
				enableTools: false,
			},
			io: { writeln: vi.fn(), writeErr: vi.fn() },
			loggerConfig: { enabled: false, level: "info", destination: "stdout" },
			systemRules: "Rules",
			defaultModel: "gpt-5.3-codex",
		});

		expect(request.provider).toBe("openai-codex");
		expect(request.apiKey).toBe("resolved-token");
		expect(request.model).toBe("gpt-5.3-codex");
	});
});

describe("isReusableConnectorSession", () => {
	it("rejects missing and terminal sessions", () => {
		expect(isReusableConnectorSession(undefined)).toBe(false);
		expect(isReusableConnectorSession({ sessionId: "" })).toBe(false);
		expect(
			isReusableConnectorSession({ sessionId: "s1", status: "completed" }),
		).toBe(false);
		expect(
			isReusableConnectorSession({ sessionId: "s1", status: "failed" }),
		).toBe(false);
		expect(
			isReusableConnectorSession({ sessionId: "s1", status: "aborted" }),
		).toBe(false);
		expect(
			isReusableConnectorSession({ sessionId: "s1", status: "cancelled" }),
		).toBe(false);
	});

	it("accepts live and status-omitted sessions", () => {
		expect(
			isReusableConnectorSession({ sessionId: "s1", status: "running" }),
		).toBe(true);
		expect(
			isReusableConnectorSession({ sessionId: "s1", status: "idle" }),
		).toBe(true);
		expect(isReusableConnectorSession({ sessionId: "s1" })).toBe(true);
	});
});
