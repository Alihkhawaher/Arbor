/**
 * Fork: live settings.
 *
 * Cline reads globalState.json and models.json once, and writes its own copy of globalState.json back over the
 * file whenever it saves a setting, so a setting changed outside VS Code (fix-cline-model, another window, an
 * editor) was lost or needed a reload. This watches both files and takes a change in. The listener passes it on
 * the way Cline's own settings page does: a new provider restarts the open task, a new model is switched into it,
 * the settings page is redrawn. The file store also reads the file again before it saves (ClineFileStorage), so
 * what was written outside survives.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { readModelsFileSync, syncStoredProviderRegistration } from "@cline/core"
import type { ApiConfiguration } from "@shared/api"
import { Logger } from "@/shared/services/Logger"
import type { StateManager } from "./StateManager"

/** previous: the API settings before the change (undefined when only models.json changed). */
export type SettingsChangedOnDisk = (previous: ApiConfiguration | undefined, changedKeys: string[]) => void

type StoredModelsFile = ReturnType<typeof readModelsFileSync>

const POLL_MS = 700

export interface LiveSettingsOptions {
	globalStatePath: string
	/** models.json; default: settings/models.json beside globalState.json. */
	modelsPath?: string
	pollMs?: number
}

export function watchLiveSettings(
	stateManager: Pick<StateManager, "getApiConfiguration" | "syncGlobalStateFromDisk">,
	listener: SettingsChangedOnDisk,
	options: LiveSettingsOptions,
): { dispose(): void } {
	const { globalStatePath } = options
	const modelsPath = options.modelsPath ?? path.join(path.dirname(globalStatePath), "settings", "models.json")
	const interval = options.pollMs ?? POLL_MS
	let busy = false
	let again = false

	const syncGlobalState = async (): Promise<void> => {
		if (busy) {
			again = true
			return
		}
		busy = true
		try {
			do {
				again = false
				const previous = stateManager.getApiConfiguration()
				const changed = await stateManager.syncGlobalStateFromDisk()
				if (changed.length > 0) {
					Logger.log(`[LiveSettings] Settings changed on disk: ${changed.join(", ")}`)
					listener(previous, changed)
				}
			} while (again)
		} catch (error) {
			Logger.error("[LiveSettings] Settings not taken in:", error)
		} finally {
			busy = false
		}
	}

	let models: StoredModelsFile | undefined
	const readModels = (): StoredModelsFile | undefined => {
		try {
			return readModelsFileSync(modelsPath)
		} catch {
			return undefined
		}
	}
	models = readModels()
	const syncModels = (): void => {
		try {
			const next = readModels()
			if (!next) {
				return
			}
			const before = models?.providers ?? {}
			for (const providerId of new Set([...Object.keys(before), ...Object.keys(next.providers)])) {
				syncStoredProviderRegistration(providerId, before[providerId], next.providers[providerId])
			}
			models = next
			Logger.log("[LiveSettings] models.json changed on disk")
			listener(undefined, [])
		} catch (error) {
			Logger.error("[LiveSettings] models.json not taken in:", error)
		}
	}

	const onGlobalState = (current: fs.Stats, previous: fs.Stats) => {
		if (current.mtimeMs !== previous.mtimeMs) void syncGlobalState()
	}
	const onModels = (current: fs.Stats, previous: fs.Stats) => {
		if (current.mtimeMs !== previous.mtimeMs) syncModels()
	}
	fs.watchFile(globalStatePath, { interval, persistent: false }, onGlobalState)
	fs.watchFile(modelsPath, { interval, persistent: false }, onModels)
	return {
		dispose() {
			fs.unwatchFile(globalStatePath, onGlobalState)
			fs.unwatchFile(modelsPath, onModels)
		},
	}
}
