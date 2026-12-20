// Fork: a tab per session. The tab keeps its task's id, so it shows the same session after VS Code reloads.
import { useEffect, useRef } from "react"

interface VsCodeApi {
	setState(state: { taskId?: string }): void
}

export function useKeepTaskId(taskId: string | undefined): void {
	const kept = useRef<string>()
	useEffect(() => {
		// No task yet can mean it is still loading: keep what is stored until a task has been shown and left.
		if (taskId === kept.current) {
			return
		}
		kept.current = taskId
		const api = (window as { __clineVsCodeApi?: VsCodeApi }).__clineVsCodeApi
		api?.setState({ taskId })
	}, [taskId])
}
