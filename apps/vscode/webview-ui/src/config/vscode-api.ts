// Global type declaration for the vscode API
declare global {
	function acquireVsCodeApi(): any
}

// Initialize the vscode API if available
const vsCodeApi = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : null

// Expose the VSCode API for debug harness access
if (vsCodeApi && typeof window !== "undefined") {
	;(window as any).__clineVsCodeApi = vsCodeApi
}

export function postMessage(message: any): void {
	if (vsCodeApi) {
		vsCodeApi.postMessage(message)
	} else {
		console.log("postMessage fallback: ", message)
	}
}
