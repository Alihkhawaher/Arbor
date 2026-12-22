/**
 * Fork: how the media tools (fork-media-generate-tools.ts) show in the chat. Their row is a `forkMedia` tool row: what
 * was asked, and, once done, the files made, which the page shows as a picture, a sound player or a video player
 * (`ForkMediaFiles.tsx`). The files ride in the row's own text, which every way of sending a row to the page keeps,
 * and are read from the tool's result, so a chat opened again shows them too.
 */

import type { ClineSayTool, ForkMediaFileInfo } from "@shared/ExtensionMessage"
import { MEDIA_GENERATION_TOOLS } from "./fork-media-generate-tools"

export function isMediaGenerationTool(toolName: string): boolean {
	return (MEDIA_GENERATION_TOOLS as readonly string[]).includes(toolName)
}

function text(input: Record<string, unknown> | undefined, key: string): string | undefined {
	const value = input?.[key]
	return typeof value === "string" && value.trim() ? value.trim() : undefined
}

/** The row for a media tool's call; `files` once its result is known. */
export function mediaToolSayTool(toolName: string, input: Record<string, unknown> | undefined, output?: string): ClineSayTool {
	const images = input?.images
	const firstImage = Array.isArray(images) ? images.find((i) => typeof i === "string") : text(input, "images")
	const source =
		toolName === "transcribe_audio" ? text(input, "path") : toolName === "edit_image" ? (firstImage as string) : undefined
	const files = output ? mediaFilesFromOutput(output) : []
	return {
		tool: "forkMedia",
		mediaTool: toolName,
		path: source,
		content: text(input, "prompt") ?? text(input, "text") ?? "",
		...(files.length > 0 ? { mediaFiles: files } : {}),
		...(toolName === "transcribe_audio" && output ? { transcript: output } : {}),
	}
}

/** The row while a media tool runs, with its latest progress note (a video's percent, predicted wait and why), or
 * undefined when the update carries no note. */
export function mediaToolProgressSayTool(toolName: string, input: unknown, update: unknown): ClineSayTool | undefined {
	const note = (update as { note?: unknown } | undefined)?.note
	if (typeof note !== "string" || !note.trim()) {
		return undefined
	}
	const parsed = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : undefined
	// The latest preview (a partial picture, a video's frame) stays shown until a newer one comes.
	const sent = (update as { preview?: unknown }).preview
	if (parsed && typeof sent === "string" && /^data:image\/[\w.+-]+;base64,/.test(sent)) {
		latestPreview.set(parsed, sent)
	}
	const preview = parsed ? latestPreview.get(parsed) : undefined
	return { ...mediaToolSayTool(toolName, parsed), progress: note.trim(), ...(preview ? { preview } : {}) }
}

/** Each running tool call's latest preview, by its input (one object for the whole call). */
const latestPreview = new WeakMap<object, string>()

const SAVED_LINE = /^Saved: (.+) \(((?:image|audio|video)\/[^,)\s]+), ([^)]+)\)\s*$/gm

/** The files a media tool's result names, on its `Saved:` lines. */
export function mediaFilesFromOutput(output: string): ForkMediaFileInfo[] {
	return [...output.matchAll(SAVED_LINE)].map((match) => ({
		path: match[1],
		mediaType: match[2],
		size: match[3],
	}))
}
