/**
 * Fork: Arbor and Cline each have a Hub of their own, for a folder of their own.
 * When `CLINE_DIR` or `CLINE_DATA_DIR` gives both the same folder, two Hubs would
 * run the same schedules twice. So Arbor's Hub holds, next to its own lock, the
 * one Cline's Hub takes in that folder: neither starts while the other runs.
 */

import { join } from "node:path";
import { type HubOwnerContext, resolveClineDataDir } from ".";
import {
	HubInstanceLock,
	HubLockHeldError,
	isHubLockHeldError,
	resolveHubInstanceLockPath,
} from "./instance-lock";

/** Cline's is "hub-production". */
export const PRODUCTION_HUB_OWNER_ID = "hub-arbor";

class ClineHubRunningError extends HubLockHeldError {
	constructor(lockFile: string) {
		super(lockFile);
		this.message = `Cline's Hub is running in this folder (${lockFile}). Arbor's can't run beside it there: close Cline, or give Arbor a folder of its own (unset CLINE_DIR and CLINE_DATA_DIR).`;
	}
}

/** The locks one Hub holds for as long as it runs. */
export interface HubLocks {
	readonly held: boolean;
	readonly lockFile: string;
	release(): void;
}

/** Throws `HubLockHeldError` when a live Hub, Arbor's or Cline's, is in the way. */
export function acquireHubLocks(owner: HubOwnerContext): HubLocks {
	const own = HubInstanceLock.acquire(
		resolveHubInstanceLockPath(owner.discoveryPath),
	);
	// Development Hubs have an owner per build, in Cline too.
	if (owner.ownerId !== PRODUCTION_HUB_OWNER_ID) return own;
	const clineLockFile = resolveHubInstanceLockPath(
		join(resolveClineDataDir(), "locks", "hub", "production.json"),
	);
	// Both were given one discovery file (CLINE_HUB_DISCOVERY_PATH).
	if (clineLockFile === own.lockFile) return own;
	let clines: HubInstanceLock;
	try {
		clines = HubInstanceLock.acquire(clineLockFile);
	} catch (error) {
		own.release();
		throw isHubLockHeldError(error)
			? new ClineHubRunningError(clineLockFile)
			: error;
	}
	return {
		get held() {
			return own.held;
		},
		lockFile: own.lockFile,
		release() {
			clines.release();
			own.release();
		},
	};
}

/** For the process that starts the Hub, so the user is told why it can't run. */
export function assertClineHubNotInFolder(owner: HubOwnerContext): void {
	if (owner.ownerId !== PRODUCTION_HUB_OWNER_ID) return;
	try {
		acquireHubLocks(owner).release();
	} catch (error) {
		// Arbor's own Hub, stopping: the one that is started waits for it.
		if (error instanceof ClineHubRunningError) throw error;
	}
}
