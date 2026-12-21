import { isNetworkPath, locateChatFile } from "@integrations/misc/fork-chat-file"
import { BooleanResponse, StringRequest } from "@shared/proto/cline/common"
import { Controller } from ".."

/**
 * Check if a file exists in the project using a relative path
 * @param controller The controller instance
 * @param request The request containing the relative file path to check
 * @returns BooleanResponse indicating whether the file exists
 */
export async function ifFileExistsRelativePath(controller: Controller, request: StringRequest): Promise<BooleanResponse> {
	// Fork: looked up as openFileRelativePath does, so what is shown as a link opens. The page asks this by itself for
	// any text in the chat, so it never reaches out to another computer.
	if (!request.value || isNetworkPath(request.value)) {
		return BooleanResponse.create({ value: false })
	}
	const file = await locateChatFile(controller.chatPathsRoot, request.value)
	return BooleanResponse.create({ value: file?.exists ?? false })
}
