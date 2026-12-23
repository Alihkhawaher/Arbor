import fs from "node:fs/promises"
import path from "node:path"

/** The size of a file, or of everything in a folder, in bytes. What can't be read counts as nothing. */
export async function folderSize(itemPath: string): Promise<number> {
	const stats = await fs.lstat(itemPath).catch(() => undefined)
	if (!stats?.isDirectory()) {
		return stats?.size ?? 0
	}
	const names = await fs.readdir(itemPath).catch(() => [])
	const sizes = await Promise.all(names.map((name) => folderSize(path.join(itemPath, name))))
	return sizes.reduce((sum, size) => sum + size, stats.size)
}
