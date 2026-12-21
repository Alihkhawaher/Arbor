// Fork: a small JSON file in Cline's data folder that Arbor keeps (projects, each session's model). Every window
// reads it again when another one changed it, and a write never leaves half a file.
import * as fs from "node:fs"
import * as path from "node:path"
import { resolveClineDataDir } from "@cline/shared/storage"
import { Logger } from "@/shared/services/Logger"

export class JsonFile<T extends object> {
	private value: T
	private readAtMs = -1

	constructor(
		readonly file: string,
		private readonly empty: () => T,
		private readonly isValid: (read: unknown) => read is T,
	) {
		this.value = empty()
	}

	/** What the file holds now. */
	read(): T {
		try {
			const changedMs = fs.statSync(this.file).mtimeMs
			if (changedMs !== this.readAtMs) {
				const read: unknown = JSON.parse(fs.readFileSync(this.file, "utf8"))
				this.value = this.isValid(read) ? read : this.empty()
				this.readAtMs = changedMs
			}
		} catch {
			// Not there yet.
		}
		return this.value
	}

	/** Changes the file: `change` gets a copy of what it holds and returns the new value. */
	update(change: (value: T) => T): T {
		const next = change(structuredClone(this.read()))
		try {
			fs.mkdirSync(path.dirname(this.file), { recursive: true })
			const temporary = `${this.file}.${process.pid}.tmp`
			fs.writeFileSync(temporary, JSON.stringify(next, null, "\t"))
			fs.renameSync(temporary, this.file)
			this.value = next
			this.readAtMs = fs.statSync(this.file).mtimeMs
		} catch (error) {
			Logger.warn(`[Arbor] Could not save ${path.basename(this.file)}:`, error)
		}
		return this.value
	}
}

/** Where Arbor's own files go: Cline's data folder, under arbor/. */
export function arborFile(name: string): string {
	return path.join(resolveClineDataDir(), "arbor", name)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value)
}
