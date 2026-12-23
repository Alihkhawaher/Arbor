import type { StringRequest } from "@/shared/proto/cline/common"
import { Empty } from "@/shared/proto/cline/common"
import { Logger } from "@/shared/services/Logger"
import type { Controller } from ".."

/**
 * Dismisses a banner
 * @param controller The controller instance
 * @param request The request containing the banner ID to dismiss
 * @returns Empty response
 */
export async function dismissBanner(controller: Controller, request: StringRequest): Promise<Empty> {
	const bannerId = request.value

	if (!bannerId) {
		return {}
	}
	const dismissed = controller.stateManager.getGlobalStateKey("dismissedBanners") || []
	if (!dismissed.some((banner) => banner.bannerId === bannerId)) {
		controller.stateManager.setGlobalState("dismissedBanners", [...dismissed, { bannerId, dismissedAt: Date.now() }])
	}
	try {
		await controller.postStateToWebview()
	} catch (error) {
		Logger.error("Failed to dismiss banner:", error)
	}
	return {}
}
