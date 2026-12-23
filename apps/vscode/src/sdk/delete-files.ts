/**
 * Delete_files, the model's way to delete: files and folders go to the recycle bin (the trash), never past it.
 *
 * The guard looks first whether the bin can take them: a drive with a bin that is on, and room in it, as Windows
 * throws the oldest things out of a full bin. What it can't take asks the user, whose yes is for that call alone.
 * A few folders are never deleted. A command that deletes asks in any case (core's command-loss.ts).
 */

import { execFile } from "node:child_process"
import * as fs from "node:fs/promises"
import * as path from "node:path"
import { promisify } from "node:util"
import { type AgentTool, type AgentToolContext, createTool } from "@cline/shared"
import { folderSize } from "@/utils/folder-size"

export const DELETE_TOOL_NAME = "delete_files"

export const DELETE_FOR_GOOD = "Delete for good"
export const KEEP_FILES = "Keep"

/** How much more a drive's bin takes, in bytes, or why it takes nothing. */
export type Bin = { room: number } | { none: string }

export interface DeletePlaces {
	/** The folder the session works in. */
	project: string
	home: string
	/** Arbor's own folders. */
	own: string[]
	/** Folders in those whose content isn't Arbor's own, such as the connectors. */
	free: string[]
	/** The system's folders. */
	system: string[]
	/** Folders kept themselves, whose content may go: the user's Desktop, Documents and so on. */
	main: string[]
}

export interface DeleteToolDeps {
	places: () => Promise<DeletePlaces>
	/** The bin of a drive or root folder. */
	bin: (root: string) => Promise<Bin>
	/** Moves to the bin or fails; it must never delete for good. */
	recycle: (file: string) => Promise<void>
	ask: (question: string, options: string[], context: AgentToolContext) => Promise<string>
}

const spelled = (file: string) => (process.platform === "linux" ? file : file.toLowerCase())

/** Whether `file` is `folder` or in it. */
function within(file: string, folder: string): boolean {
	const between = path.relative(spelled(path.resolve(folder)), spelled(path.resolve(file)))
	return between === "" || (between !== ".." && !between.startsWith(`..${path.sep}`) && !path.isAbsolute(between))
}

/** Why a file or folder is never deleted; undefined when it may be. */
export function neverDeleted(file: string, places: DeletePlaces): string | undefined {
	if (file === path.parse(file).root) {
		return "it is a whole drive"
	}
	if (within(places.project, file)) {
		return "the project's folder is in it"
	}
	if (within(places.home, file)) {
		return "the user's own folder is in it"
	}
	if (places.main.some((folder) => within(folder, file))) {
		return "it is one of the user's main folders"
	}
	if (places.system.some((folder) => within(file, folder) || within(folder, file))) {
		return "it belongs to the system"
	}
	const isFree = places.free.some((folder) => within(file, folder) && !within(folder, file))
	if (!isFree && places.own.some((folder) => within(file, folder) || within(folder, file))) {
		return "it holds Arbor's own data"
	}
	return undefined
}

/** The path itself, with links in the folders above it followed; a link is deleted, not what it leads to. */
async function realPath(file: string): Promise<string> {
	const parent = await fs.realpath(path.dirname(file)).catch(() => path.dirname(file))
	return path.join(parent, path.basename(file))
}

function sizeText(bytes: number): string {
	const units = ["bytes", "KB", "MB", "GB", "TB"]
	const at = Math.min(Math.floor(Math.log2(Math.max(bytes, 1)) / 10), units.length - 1)
	return `${Number((bytes / 1024 ** at).toFixed(1))} ${units[at]}`
}

const listed = (lines: string[]) => lines.map((line) => `- ${line}`).join("\n")

export function createDeleteTool(deps: DeleteToolDeps): AgentTool {
	return createTool<{ paths: string[] }, string>({
		name: DELETE_TOOL_NAME,
		description:
			"Delete files and folders (with all that is in them) by moving them to the recycle bin, where the user can get them back. Use this whenever something is to be deleted, not a command: rm, del, Remove-Item and the like go past the bin, so they always stop and ask the user. When the bin can't take a file, the user is asked before it is deleted for good. Delete only what the task calls for or what you made yourself.",
		inputSchema: {
			type: "object",
			properties: {
				paths: {
					type: "array",
					items: { type: "string" },
					minItems: 1,
					description: "The files and folders, as absolute paths or relative to the project's folder. No * or ?.",
				},
			},
			required: ["paths"],
			additionalProperties: false,
		},
		execute: async (input, context) => {
			const asked = (Array.isArray(input.paths) ? input.paths : [input.paths]).filter(
				(file): file is string => typeof file === "string" && file.trim() !== "",
			)
			if (asked.length === 0) {
				throw new Error("Say in `paths` what to delete.")
			}
			const places = await deps.places()
			const files = [
				...new Set(await Promise.all(asked.map((file) => realPath(path.resolve(places.project, file.trim()))))),
			]
			const refused = files.flatMap((file) => {
				const why = neverDeleted(file, places)
				return why ? [`${file}: ${why}`] : []
			})
			if (refused.length > 0) {
				throw new Error(`Nothing was deleted. Arbor never deletes these:\n${listed(refused)}`)
			}

			const missing: string[] = []
			const recyclable: string[] = []
			const others: { file: string; why: string }[] = []
			const bins = new Map<string, Bin>()
			// What is in a folder of the list goes with the folder.
			for (const file of files.filter((one) => !files.some((folder) => folder !== one && within(one, folder)))) {
				if (!(await fs.lstat(file).catch(() => undefined))) {
					missing.push(file)
					continue
				}
				const root = path.parse(file).root
				const bin = bins.get(root) ?? (await deps.bin(root))
				bins.set(root, bin)
				if ("none" in bin) {
					others.push({ file, why: bin.none })
					continue
				}
				const size = await folderSize(file)
				if (size > bin.room) {
					others.push({
						file,
						why: `it has ${sizeText(size)}, and the recycle bin has room for ${sizeText(Math.max(bin.room, 0))}`,
					})
					continue
				}
				bin.room -= size
				recyclable.push(file)
			}

			const recycled: string[] = []
			const stuck: string[] = []
			for (const file of recyclable) {
				try {
					await deps.recycle(file)
					recycled.push(file)
				} catch (error) {
					// Such as a file in use: no reason to delete it for good.
					stuck.push(`${file}: ${error instanceof Error ? error.message : String(error)}`)
				}
			}

			const said: string[] = []
			if (recycled.length > 0) {
				said.push(`Moved to the recycle bin:\n${listed(recycled)}`)
			}
			if (others.length > 0) {
				const lines = listed(others.map(({ file, why }) => `${file} (${why})`))
				const answer = await deps.ask(
					`The recycle bin can't take this:\n${lines}\nDelete it for good? It can't be brought back.`,
					[DELETE_FOR_GOOD, KEEP_FILES],
					context,
				)
				if (answer.trim() === DELETE_FOR_GOOD) {
					const gone: string[] = []
					const failed: string[] = []
					for (const { file } of others) {
						try {
							await fs.rm(file, { recursive: true })
							gone.push(file)
						} catch (error) {
							failed.push(`${file}: ${error instanceof Error ? error.message : String(error)}`)
						}
					}
					if (gone.length > 0) {
						said.push(`Deleted for good, as the user agreed:\n${listed(gone)}`)
					}
					if (failed.length > 0) {
						said.push(`Not deleted, or only in part:\n${listed(failed)}`)
					}
				} else {
					const words = answer.trim() && answer.trim() !== KEEP_FILES ? ` They said: ${answer.trim()}` : ""
					said.push(
						`Not deleted: the recycle bin can't take it, and the user keeps it.${words} Don't delete it another way.\n${lines}`,
					)
				}
			}
			if (stuck.length > 0) {
				said.push(`Not deleted, it couldn't be moved to the recycle bin (a program may have it open):\n${listed(stuck)}`)
			}
			if (missing.length > 0) {
				said.push(`Not there:\n${listed(missing)}`)
			}
			return said.join("\n\n")
		},
	}) as AgentTool
}

// ---- The bin on Windows ----

const EXPLORER = "Software\\Microsoft\\Windows\\CurrentVersion"
/** Without a size of its own, a drive's bin takes about this part of it. */
const USUAL_SHARE = 0.05

/** What a registry key says, by name in lower case. Only numbers. */
export function registryNumbers(text: string): Map<string, number> {
	return new Map(
		[...text.matchAll(/^\s+(\S+)\s+REG_DWORD\s+0x([0-9a-f]+)\s*$/gim)].map((match) => [
			match[1].toLowerCase(),
			Number.parseInt(match[2], 16),
		]),
	)
}

/** The size of what a bin holds: each thing in it has a small `$I` file with its size. */
async function binHolds(folder: string): Promise<number> {
	const names = (await fs.readdir(folder).catch(() => [])).filter((name) => name.startsWith("$I"))
	let total = 0
	for (const name of names) {
		const record = await fs.readFile(path.join(folder, name)).catch(() => undefined)
		if (record && record.length >= 16) {
			total += Number(record.readBigInt64LE(8))
		}
	}
	return total
}

/** The recycle bin of a drive. Elsewhere than on Windows a bin has no limit; the system says when it can't take a file. */
export async function recycleBinOf(root: string): Promise<Bin> {
	if (process.platform !== "win32") {
		return { room: Number.POSITIVE_INFINITY }
	}
	const system = path.join(process.env.SystemRoot || "C:\\Windows", "System32")
	const run = async (program: string, ...args: string[]) =>
		(await promisify(execFile)(path.join(system, program), args, { windowsHide: true, timeout: 10_000 })).stdout
	const numbers = (key: string) => run("reg.exe", "query", key).then(registryNumbers, () => new Map<string, number>())

	const volume = /^[a-z]:\\$/i.test(root)
		? (await run("mountvol.exe", root, "/L").catch(() => "")).match(/\{[0-9a-f-]+\}/i)?.[0]
		: undefined
	if (!volume) {
		return { none: "this drive has no recycle bin" }
	}
	const [user, machine, settings] = await Promise.all([
		numbers(`HKCU\\${EXPLORER}\\Policies\\Explorer`),
		numbers(`HKLM\\${EXPLORER}\\Policies\\Explorer`),
		numbers(`HKCU\\${EXPLORER}\\Explorer\\BitBucket\\Volume\\${volume}`),
	])
	if (user.get("norecyclefiles") || machine.get("norecyclefiles") || settings.get("nukeondelete")) {
		return { none: "the recycle bin is turned off for this drive" }
	}
	const id = (await run("whoami.exe", "/user", "/fo", "csv", "/nh").catch(() => "")).match(/S-1-[\d-]+/)?.[0]
	if (!id) {
		return { none: "Arbor couldn't look into the recycle bin" }
	}
	const megabytes = settings.get("maxcapacity")
	// A memory stick has no bin; a disk has the folder from its first use on.
	if (megabytes === undefined && !(await fs.stat(path.join(root, "$Recycle.Bin")).catch(() => undefined))) {
		return { none: "this drive has no recycle bin" }
	}
	const drive = await fs.statfs(root)
	const limit = megabytes === undefined ? drive.bsize * drive.blocks * USUAL_SHARE : megabytes * 1024 * 1024
	return { room: limit - (await binHolds(path.join(root, "$Recycle.Bin", id))) }
}
