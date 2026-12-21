// Fork: the folders whose `.clinerules/hooks` a chat lists: the window's, and the session's own working folder
// when it is another one. The session runs that folder's hooks already (HookFactory's sessionWorkspaceRoot).
import { HostProvider } from "@/hosts/host-provider"
import { isSameFolder } from "@/sdk/fork-working-folder"

export async function hookFolders(workingFolder?: string): Promise<string[]> {
	const { paths } = await HostProvider.workspace.getWorkspacePaths({})
	const windowFolders = paths.filter((folder) => folder.trim().length > 0)
	if (!workingFolder || windowFolders.some((folder) => isSameFolder(folder, workingFolder))) {
		return windowFolders
	}
	return [...windowFolders, workingFolder]
}
