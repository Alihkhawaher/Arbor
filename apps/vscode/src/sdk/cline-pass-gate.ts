import { CLINE_PASS_GONE_MESSAGE } from "@/shared/utils/cline"

export class ClinePassGoneError extends Error {
	constructor() {
		super(CLINE_PASS_GONE_MESSAGE)
		this.name = "ClinePassGoneError"
	}
}

/** Chat text for a task that failed to start or resume. The ClinePass notice is guidance, so it gets no prefix. */
export function taskErrorText(prefix: string, error: unknown): string {
	if (error instanceof ClinePassGoneError) {
		return error.message
	}
	return `${prefix}: ${error instanceof Error ? error.message : String(error)}`
}

/** Settings and tasks saved by an earlier version can still name ClinePass. */
export function isClinePass(providerId: string | undefined): boolean {
	return providerId === "cline-pass"
}

export function assertNotClinePass(providerId: string | undefined): void {
	if (isClinePass(providerId)) {
		throw new ClinePassGoneError()
	}
}
