// Fork: the provider list starts with Arbor's own entry, and Cline's own come after the other popular ones.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProviderSettingsManager } from "../storage/provider-settings-manager";
import { listLocalProviders } from "./local-provider-service";

describe("the order of the provider list", () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "arbor-provider-order-"));
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it("puts Omni Server first, and Cline's entries last of the popular ones", async () => {
		const manager = new ProviderSettingsManager({
			filePath: join(dir, "providers.json"),
		});
		const { providers } = await listLocalProviders(manager, {
			isClinePassEnabled: true,
		});
		const popular = providers.filter((provider) =>
			provider.capabilities?.includes("popular"),
		);
		expect(providers[0]?.id).toBe("omni");
		expect(popular.slice(-2).map((provider) => provider.id)).toEqual([
			"cline",
			"cline-pass",
		]);
		// The popular ones lead the list, so the same order is what the picker shows.
		expect(providers.slice(0, popular.length)).toEqual(popular);
		expect(popular.length).toBeGreaterThan(3);
	});
});
