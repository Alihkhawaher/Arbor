import { writeFile } from "@utils/fs"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { HostProvider } from "@/hosts/host-provider"
import { ShowMessageType } from "@/shared/proto/host/window"
import { Logger } from "@/shared/services/Logger"

export async function openImage(dataUri: string) {
	const matches = dataUri.match(/^data:image\/([a-zA-Z]+);base64,(.+)$/)
	if (!matches) {
		HostProvider.window.showMessage({
			type: ShowMessageType.ERROR,
			message: "Invalid data URI format",
		})
		return
	}
	const [, format, base64Data] = matches
	const imageBuffer = Buffer.from(base64Data, "base64")
	const tempFilePath = path.join(os.tmpdir(), `temp_image_${Date.now()}.${format}`)
	try {
		await writeFile(tempFilePath, new Uint8Array(imageBuffer))
		await HostProvider.window.openFile({
			filePath: tempFilePath,
		})
	} catch (error) {
		HostProvider.window.showMessage({
			type: ShowMessageType.ERROR,
			message: `Error opening image: ${error}`,
		})
	}
}

// Arbor: a binary file (an image, a PDF) opens in VS Code's own viewer. showTextDocument refuses one, so it showed
// "Could not open file!" even at the right path.
const BINARY_FILE = /\.(png|jpe?g|gif|bmp|webp|ico|tiff?|pdf|mp[34]|wav|ogg|zip|7z|exe|dll|bin)$/i

/** A file of a known binary type, or one with a NUL byte in its first 8 KB. */
export function isBinaryFile(filePath: string): boolean {
	try {
		if (!fs.statSync(filePath).isFile()) {
			return false
		}
		if (BINARY_FILE.test(filePath)) {
			return true
		}
		const fd = fs.openSync(filePath, "r")
		try {
			const head = Buffer.alloc(8192)
			const read = fs.readSync(fd, head, 0, head.length, 0)
			return head.subarray(0, read).includes(0)
		} finally {
			fs.closeSync(fd)
		}
	} catch {
		return false
	}
}

/**
 * Arbor: where a path shown in the chat is. The chat shows paths relative to the folder the task works in, but a
 * click looked them up in the folder of whatever editor was active. Tried in order: the chat's folder, the place
 * Cline found, then every workspace folder; the first that exists, else Cline's.
 */
export function findChatFile(
	relativePath: string,
	chatRoot: string | undefined,
	clinePath: string,
	workspaceFolders: readonly string[],
): string {
	if (!relativePath || path.isAbsolute(relativePath)) {
		return clinePath
	}
	const places = [
		chatRoot ? path.resolve(chatRoot, relativePath) : undefined,
		clinePath,
		...workspaceFolders.map((folder) => path.resolve(folder, relativePath)),
	]
	return places.find((place) => !!place && fs.existsSync(place)) ?? clinePath
}

export async function openFile(absolutePath: string, preserveFocus: boolean = false, preview: boolean = false) {
	if (isBinaryFile(absolutePath)) {
		try {
			await HostProvider.window.openFile({ filePath: absolutePath })
			return
		} catch (error) {
			Logger.error(`[open-file] could not open ${absolutePath}`, error)
		}
	}
	try {
		await HostProvider.window.showTextDocument({
			path: absolutePath,
			options: { preserveFocus, preview },
		})
	} catch (_error) {
		HostProvider.window.showMessage({
			type: ShowMessageType.ERROR,
			message: `Could not open file!`,
		})
	}
}
