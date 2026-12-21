import { Empty, EmptyRequest } from "@shared/proto/cline/common"
import { Controller } from ".."

/** Fork: the Settings tab's Done button closes it. */
export async function closeSettingsTab(controller: Controller, _request: EmptyRequest): Promise<Empty> {
	if (controller.tabView?.kind === "settings") {
		controller.tabView.close()
	}
	return Empty.create()
}
