// Fork: the session memory on the settings page: whether it is on, what it holds, and a button that opens its tab.
import type { MemoryStatus } from "@shared/fork-memory-status"
import { EmptyRequest, StringRequest } from "@shared/proto/cline/common"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { UiServiceClient } from "@/services/grpc-client"

const count = (n: number, one: string, more: string) => `${n.toLocaleString()} ${n === 1 ? one : more}`

function size(bytes: number): string {
	return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`
}

function holds(status: MemoryStatus): string {
	if (status.state === "unreadable") {
		return "Its file could not be read."
	}
	if (status.state === "none") {
		return "Nothing is remembered yet."
	}
	return `${count(status.sessions, "session", "sessions")}, ${count(status.entries, "entry", "entries")}, ${size(status.bytes)} on disk.`
}

export function ForkSessionMemory() {
	const [status, setStatus] = useState<MemoryStatus>()
	const [failed, setFailed] = useState(false)

	useEffect(() => {
		const load = () =>
			UiServiceClient.getSessionMemory(EmptyRequest.create({}))
				.then((answer) => {
					setStatus(JSON.parse(answer.value))
					setFailed(false)
				})
				.catch((error) => {
					console.error("Failed to read the session memory's state:", error)
					setFailed(true)
				})
		void load()
		// The page stays loaded behind other tabs while sessions add to the memory.
		window.addEventListener("focus", load)
		return () => window.removeEventListener("focus", load)
	}, [])

	const open = (what: "" | "settings") =>
		UiServiceClient.openSessionMemory(StringRequest.create({ value: what })).catch((error) =>
			console.error("Failed to open the session memory:", error),
		)

	return (
		<div className="mb-5" data-testid="fork-session-memory">
			<div className="text-xs font-medium text-foreground/80 uppercase tracking-wider mb-3">Session Memory</div>
			<div className="relative p-3 my-3 rounded-md border border-editor-widget-border/50" id="session-memory">
				<div className="flex items-center justify-between gap-3">
					<span>Memory of every session</span>
					{status && <span className="font-medium">{status.enabled ? "On" : "Off"}</span>}
				</div>
				<p className="text-xs text-description mt-1 mb-2">
					What was said and done in every session, kept on this computer so the model can look it up.{" "}
					{status && !status.enabled && "While it is off, nothing new is kept. "}
					<button
						className="p-0 border-0 bg-transparent text-link cursor-pointer hover:underline"
						onClick={() => open("settings")}
						type="button">
						Change its settings
					</button>
				</p>
				<p className="text-xs mt-0 mb-3" role="status">
					{failed ? "Its state could not be read." : status ? holds(status) : "Reading…"}
					{!failed &&
						status?.indexing &&
						` Reading past sessions: ${status.indexing.done.toLocaleString()} of ${status.indexing.total.toLocaleString()}.`}
				</p>
				<Button onClick={() => open("")} size="sm" variant="secondary">
					Open Session Memory
				</Button>
			</div>
		</div>
	)
}
