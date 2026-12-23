import path from "path"
import { HostProvider } from "@/hosts/host-provider"
import { Logger } from "@/shared/services/Logger"
import { folderSize } from "./folder-size"

/**
 * Gets the total size of tasks and checkpoints directories
 * @returns The total size in bytes, or null if calculation fails
 */
export async function getTotalTasksSize(): Promise<number | null> {
	const tasksDir = path.resolve(HostProvider.get().globalStorageFsPath, "tasks")
	const checkpointsDir = path.resolve(HostProvider.get().globalStorageFsPath, "checkpoints")

	try {
		const tasksSize = await folderSize(tasksDir)
		const checkpointsSize = await folderSize(checkpointsDir)
		return tasksSize + checkpointsSize
	} catch (error) {
		Logger.error("Failed to calculate total task size:", error)
		return null
	}
}
