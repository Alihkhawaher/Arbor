import { locateChatFile } from "@integrations/misc/fork-chat-file"
import { openFile as openFileIntegration } from "@integrations/misc/open-file"
import { Empty, StringRequest } from "@shared/proto/cline/common"
import { Logger } from "@/shared/services/Logger"
import { Controller } from ".."

/**
 * Opens a file in the editor by a relative path
 * @param controller The controller instance
 * @param request The request message containing the relative file path in the 'value' field
 * @returns Empty response
 */
export async function openFileRelativePath(controller: Controller, request: StringRequest): Promise<Empty> {
	if (!request.value) {
		return Empty.create()
	}
	// Fork: looked up where the chat's paths are relative to; "file.ts:12" opens at that line.
	const file = await locateChatFile(controller.chatPathsRoot, request.value)
	if (!file) {
		Logger.error("Error in openFileRelativePath: No workspace path available")
		return Empty.create()
	}
	const opened = openFileIntegration(file.path)
	if (file.line) {
		await opened
		const { goToLine } = await import("@/hosts/vscode/fork-go-to-line")
		goToLine(file.path, file.line)
	}

	return Empty.create()
}
