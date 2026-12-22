// Fork: the row of a media tool (generate_image, edit_image, generate_speech, transcribe_audio, generate_video):
// what was asked, then the pictures, sound and videos it made, shown in the chat, each with a link that opens its file.
import type { ClineSayTool, ForkMediaFileInfo } from "@shared/ExtensionMessage"
import { StringRequest } from "@shared/proto/cline/common"
import { useEffect, useState } from "react"
import { FileServiceClient } from "@/services/grpc-client"

const TITLES: Record<string, { ask: string; done: string; icon: string }> = {
	generate_image: { ask: "Cline wants to make a picture:", done: "Cline made a picture:", icon: "file-media" },
	edit_image: { ask: "Cline wants to change a picture:", done: "Cline changed a picture:", icon: "file-media" },
	generate_speech: { ask: "Cline wants to make speech:", done: "Cline made speech:", icon: "unmute" },
	transcribe_audio: { ask: "Cline wants to transcribe:", done: "Cline transcribed:", icon: "mic" },
	generate_video: { ask: "Cline wants to make a video:", done: "Cline made a video:", icon: "device-camera-video" },
}

function openFile(file: string) {
	FileServiceClient.openFile(StringRequest.create({ value: file })).catch((error) =>
		console.error("Failed to open file:", error),
	)
}

function blobUrl(dataUrl: string): string | undefined {
	const match = dataUrl.match(/^data:([^;,]+);base64,(.*)$/s)
	if (!match) {
		return undefined
	}
	const binary = atob(match[2])
	const bytes = new Uint8Array(binary.length)
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i)
	}
	return URL.createObjectURL(new Blob([bytes], { type: match[1] }))
}

function fileName(file: string): string {
	return file.split(/[\\/]/).pop() || file
}

/** One file: shown when it can be, and always a link that opens it. */
export function ForkMediaFile({ file }: { file: ForkMediaFileInfo }) {
	const [url, setUrl] = useState<string>()
	const [problem, setProblem] = useState<string>()

	useEffect(() => {
		let made: string | undefined
		let gone = false
		setUrl(undefined)
		setProblem(undefined)
		FileServiceClient.readMediaFile(StringRequest.create({ value: file.path }))
			.then((answer) => {
				if (gone) return
				if (!answer.value) {
					setProblem("Too large to show here.")
					return
				}
				made = blobUrl(answer.value)
				made ? setUrl(made) : setProblem("It can't be shown here.")
			})
			.catch(() => !gone && setProblem("The file isn't there any more."))
		return () => {
			gone = true
			if (made) URL.revokeObjectURL(made)
		}
	}, [file.path])

	const kind = file.mediaType.split("/")[0]
	const cantPlay = () => setProblem("It can't be played here; open the file.")
	return (
		<div className="flex flex-col gap-1" data-testid="fork-media-file">
			{url && !problem && kind === "image" && (
				// biome-ignore lint/a11y/noNoninteractiveElementInteractions: onError only says the picture can't be shown.
				<img
					alt={fileName(file.path)}
					className="max-h-96 max-w-full rounded-sm self-start"
					onError={() => setProblem("It can't be shown here; open the file.")}
					src={url}
				/>
			)}
			{url && !problem && kind === "audio" && (
				// biome-ignore lint/a11y/useMediaCaption: made speech has no caption track.
				<audio className="w-full" controls onError={cantPlay} src={url} />
			)}
			{url && !problem && kind === "video" && (
				// biome-ignore lint/a11y/useMediaCaption: a made video has no caption track.
				<video className="max-h-96 max-w-full rounded-sm self-start" controls onError={cantPlay} src={url} />
			)}
			<button
				className="text-left text-link bg-transparent border-0 p-0 cursor-pointer text-sm break-all"
				onClick={() => openFile(file.path)}
				title={file.path}
				type="button">
				{fileName(file.path)}
				{file.size ? ` (${file.size})` : ""}
			</button>
			{problem && <span className="text-description text-sm">{problem}</span>}
		</div>
	)
}

/** A preview while the tool runs (a partial picture, a video's frame). */
function ForkMediaPreview({ dataUrl }: { dataUrl: string }) {
	const [url, setUrl] = useState<string>()
	useEffect(() => {
		const made = blobUrl(dataUrl)
		setUrl(made)
		return () => {
			if (made) URL.revokeObjectURL(made)
		}
	}, [dataUrl])
	return url ? (
		<img
			alt="A preview of what is being made"
			className="max-h-64 max-w-full rounded-sm mt-2 opacity-90"
			data-testid="fork-media-preview"
			src={url}
		/>
	) : null
}

export function ForkMediaRow({ tool, isAsk, headerClassName }: { tool: ClineSayTool; isAsk: boolean; headerClassName: string }) {
	const title = TITLES[tool.mediaTool ?? ""] ?? {
		ask: "Cline wants to make media:",
		done: "Cline made media:",
		icon: "file-media",
	}
	const transcript = tool.transcript?.replace(/^[^\n]*:\n/, "")
	return (
		<div>
			<div className={headerClassName}>
				<span className={`codicon codicon-${title.icon}`} style={{ marginBottom: "-1.5px" }} />
				<span className="font-bold">{isAsk ? title.ask : title.done}</span>
			</div>
			{(tool.content || tool.path) && (
				<div className="bg-code border border-editor-group-border rounded-xs py-[9px] px-2.5 select-text whitespace-pre-wrap break-words">
					{tool.path && (
						<button
							className="text-link bg-transparent border-0 p-0 cursor-pointer block break-all text-left"
							onClick={() => openFile(tool.path ?? "")}
							type="button">
							{tool.path}
						</button>
					)}
					{tool.content}
				</div>
			)}
			{tool.preview && !tool.mediaFiles?.length && <ForkMediaPreview dataUrl={tool.preview} />}
			{tool.progress && !tool.mediaFiles?.length && (
				<div className="flex items-center gap-1.5 mt-1.5 text-description text-sm" data-testid="fork-media-progress">
					<span className="codicon codicon-loading codicon-modifier-spin" />
					<span>{tool.progress}</span>
				</div>
			)}
			{!!tool.mediaFiles?.length && (
				<div className="flex flex-col gap-3 mt-2">
					{tool.mediaFiles.map((file) => (
						<ForkMediaFile file={file} key={file.path} />
					))}
				</div>
			)}
			{transcript && (
				<div className="bg-code border border-editor-group-border rounded-xs py-[9px] px-2.5 mt-2 select-text whitespace-pre-wrap break-words">
					{transcript}
				</div>
			)}
		</div>
	)
}
