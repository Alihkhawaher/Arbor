/**
 * Fork: reading a media server's streamed answer (server-sent events), as OpenAI sends them for pictures
 * (`image_generation.partial_image`, `image_edit.partial_image`, `*.completed`), speech (`speech.audio.delta`,
 * `speech.audio.done`) and transcription (`transcript.text.delta`, `transcript.text.done`), and as our server sends a
 * video job's changes (`GET /videos/{id}/events`) and its progress events. The spec: fork/reviews/
 * media-api-spec-2026-12-22.md, section 10.
 */

export interface StreamEvent {
	/** The SSE `event:` name, else the data's own `type`, else "message". */
	type: string
	data: Record<string, unknown>
}

/** Whether the server answered with a stream rather than a plain answer (a server without streaming does). */
export function isEventStream(response: Response): boolean {
	return (response.headers.get("content-type") ?? "").toLowerCase().includes("text/event-stream")
}

/** The events of a stream, in order. Data that isn't a JSON object, and `[DONE]`, are skipped. */
export async function* readEvents(response: Response): AsyncGenerator<StreamEvent> {
	const reader = response.body?.getReader()
	if (!reader) {
		return
	}
	const decoder = new TextDecoder()
	let buffer = ""
	try {
		for (;;) {
			const { done, value } = await reader.read()
			buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
			const blocks = buffer.split(/\r?\n\r?\n/)
			buffer = done ? "" : (blocks.pop() ?? "")
			for (const block of blocks) {
				const event = parseBlock(block)
				if (event) {
					yield event
				}
			}
			if (done) {
				return
			}
		}
	} finally {
		reader.releaseLock()
		await response.body?.cancel().catch(() => {})
	}
}

function parseBlock(block: string): StreamEvent | undefined {
	let name = ""
	const data: string[] = []
	for (const line of block.split(/\r?\n/)) {
		if (line.startsWith("event:")) {
			name = line.slice(6).trim()
		} else if (line.startsWith("data:")) {
			data.push(line.slice(5).replace(/^ /, ""))
		}
	}
	const text = data.join("\n").trim()
	if (!text || text === "[DONE]") {
		return undefined
	}
	let value: unknown
	try {
		value = JSON.parse(text)
	} catch {
		return undefined
	}
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return undefined
	}
	const object = value as Record<string, unknown>
	return { type: name || (typeof object.type === "string" ? object.type : "message"), data: object }
}

/** An `error` event's message, in OpenAI's shape (`{error: {message}}`) or flat (`{message}`). */
export function streamError(data: Record<string, unknown>): string {
	const error = data.error
	if (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
		return (error as { message: string }).message
	}
	if (typeof error === "string") return error
	return typeof data.message === "string" ? data.message : "the server sent an error without a message"
}

/** A progress line from our server's progress event (phase, step, steps, percent or progress, expected_seconds), or undefined
 * when the event has none of them: an event of a kind we don't know is ignored. */
export function progressNote(what: string, data: Record<string, unknown>): string | undefined {
	const parts: string[] = []
	if (typeof data.phase === "string" && data.phase) parts.push(data.phase)
	if (typeof data.step === "number" && typeof data.steps === "number") parts.push(`step ${data.step} of ${data.steps}`)
	// The server's progress events say percent; a video job object says progress.
	const percent = typeof data.percent === "number" ? data.percent : data.progress
	if (typeof percent === "number") parts.push(`${Math.round(percent)}%`)
	if (typeof data.expected_seconds === "number") {
		parts.push(`about ${Math.max(1, Math.round(data.expected_seconds))} s left`)
	}
	return parts.length ? `${what}: ${parts.join(", ")}` : undefined
}

/** The base64 bytes in a field, or undefined. */
export function base64Field(data: Record<string, unknown>, ...names: string[]): Uint8Array | undefined {
	for (const name of names) {
		const value = data[name]
		if (typeof value === "string" && value) {
			const match = value.match(/^data:[^;,]+;base64,(.*)$/s)
			return new Uint8Array(Buffer.from(match ? match[1] : value, "base64"))
		}
	}
	return undefined
}
