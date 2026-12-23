// Arbor uses `cline` with an API key only and has no `cline-pass`. What an earlier version saved for
// them stays in providers.json, is not used, and does not get in the way.
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as LlmsModels from "@cline/llms";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	getPersistedProviderApiKey,
	resolveProviderApiKeyFromSettings,
} from "../../auth/provider-auth-registry";
import { RuntimeOAuthTokenManager } from "../../runtime/orchestration/runtime-oauth-token-manager";
import { toProviderConfig } from "../llms/provider-settings";
import { listLocalProviders } from "../providers/local-provider-service";
import { isProviderSettingsUsable } from "../providers/provider-readiness";
import { ProviderSettingsManager } from "./provider-settings-manager";

const OLD_SIGN_IN = {
	accessToken: "workos:old",
	refreshToken: "old-refresh",
	accountId: "old-account",
	expiresAt: 1,
};

describe("settings an earlier version saved for Cline", () => {
	let dir: string;
	let filePath: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "arbor-old-cline-settings-"));
		filePath = join(dir, "data", "settings", "providers.json");
		mkdirSync(dirname(filePath), { recursive: true });
	});
	afterEach(() => {
		LlmsModels.resetRegistry();
		rmSync(dir, { recursive: true, force: true });
	});

	function open(
		lastUsedProvider: string,
		providers: Record<string, Record<string, unknown>>,
	): ProviderSettingsManager {
		const entries = Object.fromEntries(
			Object.entries(providers).map(([id, settings]) => [
				id,
				{
					settings: { provider: id, ...settings },
					updatedAt: "2026-01-01T00:00:00.000Z",
					tokenSource: "oauth",
				},
			]),
		);
		writeFileSync(
			filePath,
			JSON.stringify({ version: 1, lastUsedProvider, providers: entries }),
		);
		return new ProviderSettingsManager({ filePath });
	}

	function saveAnotherProvider(manager: ProviderSettingsManager): void {
		manager.saveProviderSettings({ provider: "anthropic", apiKey: "other" });
	}

	const stored = () => JSON.parse(readFileSync(filePath, "utf8")).providers;

	it("never uses the old sign-in token as a key, and keeps it in the file", async () => {
		const manager = open("cline", { cline: { auth: OLD_SIGN_IN } });
		const settings = manager.getProviderSettings("cline");
		if (!settings) throw new Error("the cline entry was not read");

		expect(getPersistedProviderApiKey("cline", settings)).toBeUndefined();
		expect(resolveProviderApiKeyFromSettings(manager, "cline")).toBeUndefined();
		for (const config of [
			toProviderConfig(settings),
			manager.getProviderConfig("cline"),
			manager.getLastUsedProviderConfig(),
		]) {
			expect(config?.providerId).toBe("cline");
			expect(config?.apiKey).toBeUndefined();
			expect(config?.accessToken).toBeUndefined();
			expect(config?.refreshToken).toBeUndefined();
			expect(config?.accountId).toBeUndefined();
		}
		expect(isProviderSettingsUsable("cline", settings)).toBe(false);
		const { providers } = await listLocalProviders(manager);
		expect(providers.find((provider) => provider.id === "cline")).toMatchObject(
			{ configured: false, oauthAccessTokenPresent: false },
		);
		await expect(
			new RuntimeOAuthTokenManager({
				providerSettingsManager: manager,
			}).resolveProviderApiKey({ providerId: "cline", forceRefresh: true }),
		).resolves.toBeNull();

		saveAnotherProvider(manager);

		expect(stored().cline.settings.auth).toEqual(OLD_SIGN_IN);
	});

	it.each([
		["apiKey", { apiKey: "my-key", auth: OLD_SIGN_IN }],
		["auth.apiKey", { auth: { ...OLD_SIGN_IN, apiKey: "my-key" } }],
	])("uses the key in %s beside an old sign-in token", (_field, cline) => {
		const manager = open("cline", { cline });
		const settings = manager.getProviderSettings("cline");

		expect(resolveProviderApiKeyFromSettings(manager, "cline")).toBe("my-key");
		expect(manager.getProviderConfig("cline")?.apiKey).toBe("my-key");
		expect(manager.getProviderConfig("cline")?.accessToken).toBeUndefined();
		expect(isProviderSettingsUsable("cline", settings)).toBe(true);
	});

	it("never uses or lists a cline-pass entry that carries the old sign-in and an address", async () => {
		const saved = {
			auth: OLD_SIGN_IN,
			baseUrl: "https://service.example/v1",
			model: "cline-pass/glm-5.2",
		};
		const manager = open("cline-pass", { "cline-pass": saved });

		expect(manager.getLastUsedProviderConfig()?.apiKey).toBeUndefined();
		expect(manager.getLastUsedProviderConfig()?.accessToken).toBeUndefined();
		const { providers } = await listLocalProviders(manager);
		expect(providers.map((provider) => provider.id)).not.toContain(
			"cline-pass",
		);

		saveAnotherProvider(manager);

		expect(stored()["cline-pass"].settings).toMatchObject(saved);
	});

	it("reads a cline-pass entry, does not list it and does not remove it", async () => {
		const manager = open("cline-pass", {
			cline: { auth: OLD_SIGN_IN },
			"cline-pass": { model: "cline-pass/glm-5.2" },
		});

		expect(manager.read().lastUsedProvider).toBe("cline-pass");
		expect(manager.getLastUsedProviderSettings()).toEqual({
			provider: "cline-pass",
			model: "cline-pass/glm-5.2",
		});
		expect(manager.getLastUsedProviderConfig()?.apiKey).toBeUndefined();
		const { providers } = await listLocalProviders(manager);
		expect(providers.map((provider) => provider.id)).not.toContain(
			"cline-pass",
		);

		saveAnotherProvider(manager);

		expect(stored()["cline-pass"].settings).toEqual({
			provider: "cline-pass",
			model: "cline-pass/glm-5.2",
		});
	});
});
