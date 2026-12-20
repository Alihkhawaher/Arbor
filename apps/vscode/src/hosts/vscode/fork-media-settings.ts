// Fork: the settings of the read_media tool (sdk/fork-media-tool.ts).
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import type { MediaSettings } from "@/sdk/fork-media-tool"

export function readMediaSettings(): MediaSettings {
	const config = vscode.workspace.getConfiguration(`${ExtensionRegistryInfo.prefix}.media`)
	const keyVariable = config.get<string>("apiKeyVariable", "")?.trim()
	return {
		baseUrl: config.get<string>("baseUrl", "") ?? "",
		model: config.get<string>("model", "") ?? "",
		soundApi: config.get<string>("soundApi", "transcriptions") === "chat" ? "chat" : "transcriptions",
		// The key itself is never kept in VS Code's settings, which are plain text and can be synced.
		apiKey: keyVariable ? process.env[keyVariable] : undefined,
		ffmpegPath: config.get<string>("ffmpegPath", "ffmpeg") ?? "ffmpeg",
	}
}
