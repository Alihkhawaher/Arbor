import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderSettingsManager } from "@cline/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TuiProps } from "../tui/types";
import { isProviderConfigured } from "../tui/utils/provider-configured";
import {
	CLINE_PASS_REMOVED_MESSAGE,
	CLINE_SIGN_IN_REMOVED_MESSAGE,
	getRetiredProviderMessage,
} from "./retired-providers";

let dir: string;
let filePath: string;

/** A made-up providers.json as an older version left it. */
function writeSaved(settings: { provider: string } & Record<string, unknown>) {
	writeFileSync(
		filePath,
		JSON.stringify({
			version: 1,
			lastUsedProvider: settings.provider,
			providers: {
				[settings.provider]: {
					settings,
					updatedAt: "2026-01-01T00:00:00.000Z",
					tokenSource: "manual",
				},
			},
		}),
	);
	return readFileSync(filePath, "utf8");
}

function startupCheck() {
	const settings = new ProviderSettingsManager({
		filePath,
	}).getLastUsedProviderSettings();
	const providerId = settings?.provider ?? "cline";
	return {
		message: getRetiredProviderMessage(providerId, settings),
		configured: isProviderConfigured({
			providerId,
			apiKey: "",
		} as TuiProps["config"]),
	};
}

describe("saved providers that no longer work", () => {
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "arbor-retired-providers-"));
		filePath = join(dir, "providers.json");
		vi.stubEnv("HOME", dir);
		vi.stubEnv("USERPROFILE", dir);
		vi.stubEnv("CLINE_PROVIDER_SETTINGS_PATH", filePath);
		vi.stubEnv("CLINE_API_KEY", "");
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		rmSync(dir, { recursive: true, force: true });
	});

	it("asks to set up again for an old Cline sign-in without an API key", () => {
		const saved = writeSaved({
			provider: "cline",
			auth: { accessToken: "workos:old-token", refreshToken: "old-refresh" },
		});

		expect(startupCheck()).toEqual({
			message: CLINE_SIGN_IN_REMOVED_MESSAGE,
			configured: false,
		});
		expect(readFileSync(filePath, "utf8")).toBe(saved);
	});

	it("asks to set up again for a saved ClinePass provider", () => {
		const saved = writeSaved({ provider: "cline-pass", apiKey: "old-key" });

		expect(startupCheck()).toEqual({
			message: CLINE_PASS_REMOVED_MESSAGE,
			configured: false,
		});
		expect(readFileSync(filePath, "utf8")).toBe(saved);
	});

	it("accepts Cline with an API key, saved or given from outside", () => {
		writeSaved({ provider: "cline", apiKey: "saved-key" });
		expect(startupCheck()).toEqual({ message: undefined, configured: true });

		const oldSignIn = {
			provider: "cline",
			auth: { accessToken: "workos:old-token" },
		};
		expect(
			getRetiredProviderMessage("cline", oldSignIn, "given-key"),
		).toBeUndefined();
		vi.stubEnv("CLINE_API_KEY", "env-key");
		expect(getRetiredProviderMessage("cline", oldSignIn)).toBeUndefined();
	});
});
