import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	acquireHubLocks,
	assertClineHubNotInFolder,
} from "./fork-cline-hub-lock";
import { HubInstanceLock, isHubLockHeldError } from "./instance-lock";
import {
	resolveProductionHubOwnerContext,
	resolveSharedHubOwnerContext,
} from "./workspace";

let dataDir: string;
/** What Cline 4.1.30's Hub locks in its data folder. */
let clineLockFile: string;

beforeEach(() => {
	dataDir = mkdtempSync(join(tmpdir(), "arbor-hub-locks-"));
	clineLockFile = join(dataDir, "locks/hub/production.json.instance.lock");
	vi.stubEnv("CLINE_DATA_DIR", dataDir);
	vi.stubEnv("CLINE_HUB_DISCOVERY_PATH", "");
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(dataDir, { recursive: true, force: true });
});

describe("Arbor's and Cline's Hub in one folder", () => {
	it("doesn't start while Cline's runs, and says why", () => {
		const cline = HubInstanceLock.acquire(clineLockFile);
		const start = () => acquireHubLocks(resolveProductionHubOwnerContext());
		expect(start).toThrow("Cline's Hub is running in this folder");
		try {
			start();
		} catch (error) {
			expect(isHubLockHeldError(error)).toBe(true);
		}
		const check = () =>
			assertClineHubNotInFolder(resolveProductionHubOwnerContext());
		expect(check).toThrow("close Cline");
		cline.release();
		// The failed starts left nothing locked.
		const locks = start();
		expect(check).not.toThrow();
		locks.release();
	});

	it("keeps Cline's from starting until it stops", () => {
		const locks = acquireHubLocks(resolveProductionHubOwnerContext());
		expect(locks.held).toBe(true);
		expect(() => HubInstanceLock.acquire(clineLockFile)).toThrow();
		locks.release();
		HubInstanceLock.acquire(clineLockFile).release();
	});

	it("leaves development Hubs alone", () => {
		const cline = HubInstanceLock.acquire(clineLockFile);
		acquireHubLocks(resolveSharedHubOwnerContext()).release();
		cline.release();
	});
});
