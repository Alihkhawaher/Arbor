import type { AutoApprovalSettings } from "@shared/AutoApprovalSettings"
import type { StorageContext } from "@/shared/storage/storage-context"

const DONE_KEY = "mcpToolsAskSet"

/**
 * "Use MCP servers" was on without anyone having chosen it. Turned off once, so MCP tools that don't only read ask; a
 * user who turns it on again keeps it.
 */
export function askForMcpToolsOnce(storage: Pick<StorageContext, "globalState">): void {
	if (storage.globalState.get<boolean>(DONE_KEY)) {
		return
	}
	const settings = storage.globalState.get<AutoApprovalSettings>("autoApprovalSettings")
	if (settings?.actions?.useMcp) {
		storage.globalState.update("autoApprovalSettings", {
			...settings,
			version: (settings.version ?? 1) + 1,
			actions: { ...settings.actions, useMcp: false },
		})
	}
	storage.globalState.update(DONE_KEY, true)
}
