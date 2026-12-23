import { StringRequest } from "@shared/proto/cline/common"
import { TaskResponse } from "@shared/proto/cline/task"
import { Logger } from "@/shared/services/Logger"
import { Controller } from ".."
import { sendChatButtonClickedEvent } from "../ui/subscribeToChatButtonClicked"

/**
 * Shows a task with the specified ID by loading its messages from disk.
 * Task lookup/loading is delegated to the SDK-backed controller.
 */
export async function showTaskWithId(controller: Controller, request: StringRequest): Promise<TaskResponse> {
	try {
		// Arbor: a tab per session. It opens in its own tab, or here when this one is empty.
		if (controller.tabView) {
			await controller.openTask(request.value)
			return TaskResponse.create({ id: request.value })
		}
		const response = await controller.showTaskWithId(request.value)
		await sendChatButtonClickedEvent(controller)
		return response
	} catch (error) {
		Logger.error("Error in showTaskWithId:", error)
		throw error
	}
}
