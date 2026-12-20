import { workspaceResolver } from "@core/workspace"
import { findChatFile, openFile as openFileIntegration } from "@integrations/misc/open-file"
import { Empty, StringRequest } from "@shared/proto/cline/common"
import { getWorkspacePath } from "@utils/path"
import { HostProvider } from "@/hosts/host-provider"
import { Logger } from "@/shared/services/Logger"
import { Controller } from ".."

/**
 * Opens a file in the editor by a relative path
 * @param controller The controller instance
 * @param request The request message containing the relative file path in the 'value' field
 * @returns Empty response
 */
export async function openFileRelativePath(controller: Controller, request: StringRequest): Promise<Empty> {
	const workspacePath = await getWorkspacePath()

	if (!workspacePath) {
		Logger.error("Error in openFileRelativePath: No workspace path available")
		return Empty.create()
	}

	if (request.value) {
		// Resolve the relative path to absolute path
		const resolvedPath = workspaceResolver.resolveWorkspacePath(
			workspacePath,
			request.value,
			"Controller.openFileRelativePath",
		)
		const clinePath = typeof resolvedPath === "string" ? resolvedPath : resolvedPath.absolutePath
		// Fork: looked up where the chat's paths are relative to.
		const workspaceFolders = (await HostProvider.workspace.getWorkspacePaths({}).catch(() => undefined))?.paths ?? []
		const absolutePath = findChatFile(request.value, controller.chatPathsRoot, clinePath, workspaceFolders)

		// Open the file using the existing integration
		openFileIntegration(absolutePath)
	}

	return Empty.create()
}
