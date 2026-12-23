// The delete_files tool in VS Code: its recycle bin, and the folders that are never deleted (sdk/delete-files.ts).
import * as os from "node:os"
import * as path from "node:path"
import type { AgentTool } from "@cline/shared"
import * as vscode from "vscode"
import { HostProvider } from "@/hosts/host-provider"
import { createDeleteTool, type DeleteToolDeps, recycleBinOf } from "@/sdk/delete-files"
import { resolveArborDir } from "@/shared/storage/arbor-dir"
import { connectorsFolder } from "./connectors-host"

function systemFolders(): string[] {
	const env = process.env
	return process.platform === "win32"
		? [env.SystemRoot || "C:\\Windows", env.ProgramFiles, env["ProgramFiles(x86)"]].filter((folder) => folder !== undefined)
		: ["/bin", "/boot", "/etc", "/lib", "/sbin", "/usr", "/System", "/Library"]
}

/** The folders everybody has in their own; Windows may keep them in OneDrive. */
function mainFolders(): string[] {
	const names = ["Desktop", "Documents", "Downloads", "Pictures", "Music", "Videos", "Movies", "AppData", "Library"]
	const oneDrive = process.env.OneDrive
	return [os.homedir(), ...(oneDrive ? [oneDrive] : [])].flatMap((home) => [
		home,
		...names.map((name) => path.join(home, name)),
	])
}

export function createArborDeleteTool(deps: { getWorkspaceRoot: () => Promise<string>; ask: DeleteToolDeps["ask"] }): AgentTool {
	return createDeleteTool({
		places: async () => {
			const storage = HostProvider.get().globalStorageFsPath
			return {
				project: await deps.getWorkspaceRoot(),
				home: os.homedir(),
				own: [path.join(resolveArborDir(), "data"), storage],
				free: [connectorsFolder(), path.join(storage, "fork", "example")],
				system: systemFolders(),
				main: mainFolders(),
			}
		},
		bin: async (root) =>
			vscode.env.remoteName ? { none: "VS Code has no recycle bin on another computer" } : recycleBinOf(root),
		// VS Code gives it to the system's bin or fails; it doesn't delete for good instead.
		recycle: async (file) => vscode.workspace.fs.delete(vscode.Uri.file(file), { recursive: true, useTrash: true }),
		ask: deps.ask,
	})
}
