/** Fork: the session memory's state, as the settings page and the memory's tab show it. */
export interface MemoryStatus {
	/** arbor.memory.enabled */
	enabled: boolean
	/** none: nothing is kept yet; unreadable: the file is there but could not be read. */
	state: "ready" | "none" | "unreadable"
	sessions: number
	entries: number
	/** On disk, with SQLite's own files beside it. */
	bytes: number
	/** Past sessions still being read in. */
	indexing?: { done: number; total: number }
}
