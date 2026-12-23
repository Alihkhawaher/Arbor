import { type ChildProcess, spawn } from "node:child_process";

/** Ends a process with all that it has started. Outside of Windows that needs one that leads a group of its own (`detached`). */
export function endAll(child: ChildProcess): void {
	if (!child.pid || child.exitCode !== null) return;
	if (process.platform === "win32") spawn("taskkill", ["/T", "/F", "/PID", `${child.pid}`], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
	else {
		try {
			process.kill(-child.pid, "SIGKILL");
		} catch {
			child.kill("SIGKILL");
		}
	}
}
