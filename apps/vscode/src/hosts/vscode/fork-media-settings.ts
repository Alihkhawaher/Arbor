// Fork: the settings of the media tools (sdk/fork-media-tool.ts, sdk/fork-media-generate-tools.ts).
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import { MEDIA_MODEL_KEYS, type MediaGenerationSettings, type MediaModelKey } from "@/sdk/fork-media-generate-tools"
import type { MediaSettings } from "@/sdk/fork-media-tool"

function mediaConfig() {
	return vscode.workspace.getConfiguration(`${ExtensionRegistryInfo.prefix}.media`)
}

function apiKey(config: vscode.WorkspaceConfiguration): string | undefined {
	const keyVariable = config.get<string>("apiKeyVariable", "")?.trim()
	// The key itself is never kept in VS Code's settings, which are plain text and can be synced.
	return keyVariable ? process.env[keyVariable] : undefined
}

export function readMediaSettings(): MediaSettings {
	const config = mediaConfig()
	return {
		baseUrl: config.get<string>("baseUrl", "") ?? "",
		model: config.get<string>("model", "") ?? "",
		soundApi: config.get<string>("soundApi", "transcriptions") === "chat" ? "chat" : "transcriptions",
		apiKey: apiKey(config),
		ffmpegPath: config.get<string>("ffmpegPath", "ffmpeg") ?? "ffmpeg",
	}
}

export function readMediaGenerationSettings(): MediaGenerationSettings {
	const config = mediaConfig()
	const text = (key: string) => (config.get<string>(key, "") ?? "").trim()
	return {
		imageModel: text("imageModel"),
		imageEditModel: text("imageEditModel"),
		speechModel: text("speechModel"),
		speechVoice: text("speechVoice") || "alloy",
		transcriptionModel: text("transcriptionModel"),
		videoModel: text("videoModel"),
		autoModels: config.get<boolean>("autoModels", true),
		outputFolder: text("outputFolder") || "media",
		baseUrl: text("baseUrl"),
		apiKey: apiKey(config),
		ffmpegPath: text("ffmpegPath") || "ffmpeg",
	}
}

/** Calls back when a setting that decides which media tools there are, or how they are offered, changes. */
export function onMediaModelsChanged(changed: () => void): vscode.Disposable {
	const keys = [...MEDIA_MODEL_KEYS, "autoModels", "baseUrl", "apiKeyVariable"]
	return vscode.workspace.onDidChangeConfiguration((event) => {
		if (keys.some((key) => event.affectsConfiguration(`${ExtensionRegistryInfo.prefix}.media.${key}`))) {
			changed()
		}
	})
}

/** The models the settings page shows, by their key in `arbor.media`. */
export function readMediaModels(): Record<MediaModelKey, string> {
	const config = mediaConfig()
	return Object.fromEntries(MEDIA_MODEL_KEYS.map((key) => [key, (config.get<string>(key, "") ?? "").trim()])) as Record<
		MediaModelKey,
		string
	>
}

export async function writeMediaModel(key: string, value: string): Promise<void> {
	if (!(MEDIA_MODEL_KEYS as readonly string[]).includes(key)) {
		throw new Error(`Not a media setting: ${key}`)
	}
	await mediaConfig().update(key, value.trim(), vscode.ConfigurationTarget.Global)
}
