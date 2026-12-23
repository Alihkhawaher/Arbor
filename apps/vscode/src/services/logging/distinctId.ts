import { randomUUID } from "node:crypto"
import { machineId } from "node-machine-id"
import { HostRegistryInfo } from "@/registry"
import { Logger } from "@/shared/services/Logger"
import { StorageContext } from "@/shared/storage"

/*
 * Unique identifier for the current installation.
 */
let _distinctId = ""

/**
 * Some environments don't return a value for the machine ID. For these situations we generated
 * a unique ID and store it locally.
 */
export const _GENERATED_MACHINE_ID_KEY = "cline.generatedMachineId"

export async function initializeDistinctId(storage: StorageContext, uuid: () => string = randomUUID) {
	// Try to read the ID from storage.
	let distinctId = storage.globalState.get<string>(_GENERATED_MACHINE_ID_KEY)

	if (!distinctId) {
		// Get the ID from the host environment.
		distinctId = await getMachineId()
	}
	if (!distinctId) {
		// Fallback to generating a unique ID and keeping in global storage.
		Logger.warn("No machine ID found, generating UUID")
		distinctId = `cl-${uuid()}`
		storage.globalState.update(_GENERATED_MACHINE_ID_KEY, distinctId)
	}

	setDistinctId(distinctId)

	await HostRegistryInfo.init()

	Logger.log("[DistinctId] initialized:", distinctId)
}

/*
 * Get machine ID using node-machine-id package
 */
async function getMachineId(): Promise<string | undefined> {
	try {
		// Get the machine ID using node-machine-id package
		// This provides a deterministic ID across different operating systems
		const id = await machineId()
		return id
	} catch (error) {
		Logger.log("[DistinctId] Failed to get machine ID from node-machine-id", error)
		return undefined
	}
}

/*
 * Set the distinct ID.
 */
export function setDistinctId(newId: string) {
	if (_distinctId && _distinctId !== newId) {
		Logger.log("[DistinctId] Updating...", `From ${_distinctId} to ${newId}`)
	}
	_distinctId = newId
}

/*
 * Unique identifier for the current installation: the machine ID, or the generated ID as a fallback.
 * Hook scripts get it as userId, and the user's own blob storage keeps this PC's tasks under it.
 */
export function getDistinctId() {
	if (!_distinctId) {
		Logger.debug("[DistinctId] Not initialized. Call initializeDistinctId() first.")
	}
	return _distinctId
}
