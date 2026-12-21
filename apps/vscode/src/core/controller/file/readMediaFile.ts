import * as fs from "node:fs/promises"
import * as path from "node:path"
import { isNetworkPath, locateChatFile } from "@integrations/misc/fork-chat-file"
import { String as ProtoString, StringRequest } from "@shared/proto/cline/common"
import { Controller } from ".."

/** Larger files are offered as a link that opens them, not shown in the chat. */
export const MAX_SHOWN_MEDIA_BYTES = 64 * 1024 * 1024

export const SHOWN_MEDIA_TYPES: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".opus": "audio/ogg",
	".aac": "audio/aac",
	".flac": "audio/flac",
	".m4a": "audio/mp4",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".mov": "video/quicktime",
}

/**
 * Fork: a file a media tool made (sdk/fork-media-generate-tools.ts), for the chat to show. Only pictures, sound and
 * videos, never from another computer; empty when it is too large to show.
 */
export async function readMediaFile(controller: Controller, request: StringRequest): Promise<ProtoString> {
	const given = request.value?.trim()
	if (!given || isNetworkPath(given)) {
		throw new Error("No file to show.")
	}
	const file = path.isAbsolute(given) ? given : (await locateChatFile(controller.chatPathsRoot, given))?.path
	const mediaType = file && SHOWN_MEDIA_TYPES[path.extname(file).toLowerCase()]
	if (!file || !mediaType) {
		throw new Error(`Not a picture, sound or video: ${given}`)
	}
	const stat = await fs.stat(file)
	if (!stat.isFile()) {
		throw new Error(`Not a file: ${given}`)
	}
	if (stat.size > MAX_SHOWN_MEDIA_BYTES) {
		return ProtoString.create({ value: "" })
	}
	const data = await fs.readFile(file)
	return ProtoString.create({ value: `data:${mediaType};base64,${data.toString("base64")}` })
}
