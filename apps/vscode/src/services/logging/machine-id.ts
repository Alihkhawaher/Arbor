import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { hostname } from "node:os"
import * as path from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

/** What the operating system calls this computer: made when it was installed, and the same after every restart. */
async function systemId(): Promise<string> {
	if (process.platform === "win32") {
		const reg = path.join(process.env.windir ?? "C:\\Windows", "System32", "reg.exe")
		const key = "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography"
		const { stdout } = await run(reg, ["query", key, "/v", "MachineGuid"], { windowsHide: true })
		return stdout.split("REG_SZ")[1] ?? ""
	}
	if (process.platform === "darwin") {
		const { stdout } = await run("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"])
		return /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(stdout)?.[1] ?? ""
	}
	for (const file of ["/var/lib/dbus/machine-id", "/etc/machine-id"]) {
		const id = await readFile(file, "utf8").catch(() => "")
		if (id.trim()) {
			return id.split("\n")[0]
		}
	}
	return hostname()
}

/** This computer's id as a hash, so the system's own id is never passed on. Empty when the system has none. */
export async function machineId(): Promise<string> {
	const id = (await systemId()).replace(/\s+/g, "").toLowerCase()
	return id && createHash("sha256").update(id).digest("hex")
}
