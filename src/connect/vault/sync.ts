/** The sync of the vault with the Windows app. */

import type { VaultSync } from "../../api";

export class Sync implements VaultSync {
	state = async () => ({ can: false, why: "This version of Arbor can't sync yet.", now: null, last: null });
	start = () => Promise.reject(new Error("This version of Arbor can't sync yet."));
	cancel = async () => {};
}
