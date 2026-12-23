import { randomUUID } from "node:crypto"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { Socket } from "node:net"
import {
	E2E_MOCK_API_RESPONSES,
	E2E_MOCK_CLINE_MODELS,
	E2E_MOCK_CLINE_RECOMMENDED_MODELS,
	E2E_MOCK_EDITOR_TOOL_CALL,
	E2E_MOCK_POWERSHELL_TOOL_CALL,
	E2E_REGISTERED_MOCK_ENDPOINTS,
} from "./api"

const E2E_API_SERVER_PORT = 7777

export const MOCK_CLINE_API_SERVER_URL = `http://localhost:${E2E_API_SERVER_PORT}`

const useVerboseLogging = process.env.CLINE_E2E_TESTS_VERBOSE === "true"
function log(...args: unknown[]) {
	if (useVerboseLogging) {
		console.log("[ClineApiServerMock]", ...args)
	}
}

export class ClineApiServerMock {
	static globalSharedServer: ClineApiServerMock | null = null
	static globalSockets: Set<Socket> = new Set()

	private spendLimitExceeded = false
	private checkpointProbeRelease: Promise<void> | undefined
	private releaseCheckpointProbeGate: (() => void) | undefined
	public generationCounter = 0

	constructor(public readonly server: Server) {}

	/**
	 * Puts the mock server into "spend limit exceeded" mode.
	 * While true, POST /api/v1/chat/completions returns 429 SPEND_LIMIT_EXCEEDED
	 * instead of a normal streaming response.
	 * Toggle off to resume normal behaviour.
	 */
	public setSpendLimitExceeded(exceeded: boolean) {
		this.spendLimitExceeded = exceeded
	}

	public holdCheckpointProbe(): void {
		this.releaseCheckpointProbe()
		this.checkpointProbeRelease = new Promise((resolve) => {
			this.releaseCheckpointProbeGate = resolve
		})
	}

	public releaseCheckpointProbe(): void {
		this.releaseCheckpointProbeGate?.()
		this.releaseCheckpointProbeGate = undefined
		this.checkpointProbeRelease = undefined
	}

	// Helper to match routes against registered endpoints and extract parameters
	private static matchRoute(
		path: string,
		method: string,
	): {
		matched: boolean
		baseRoute?: string
		endpoint?: string
	} {
		for (const [baseRoute, methods] of Object.entries(E2E_REGISTERED_MOCK_ENDPOINTS)) {
			const methodEndpoints = methods[method as keyof typeof methods]
			const endpoint = methodEndpoints?.find((candidate) => path === `${baseRoute}${candidate}`)
			if (endpoint !== undefined) {
				return { matched: true, baseRoute, endpoint }
			}
		}

		return { matched: false }
	}

	// Starts the global shared server
	public static async startGlobalServer(): Promise<ClineApiServerMock> {
		log("=== SERVER FIXTURE CALLED ===")
		if (ClineApiServerMock.globalSharedServer) {
			log("Using existing global server")
			return ClineApiServerMock.globalSharedServer
		}

		log("Starting global server...")
		const server = createServer((req: IncomingMessage, res: ServerResponse) => {
			// Parse URL and method
			const parsedUrl = new URL(req.url || "/", MOCK_CLINE_API_SERVER_URL)
			const path = parsedUrl.pathname
			const query = Object.fromEntries(parsedUrl.searchParams.entries())
			const method = req.method || "GET"

			// Helper to read request body
			const readBody = (): Promise<string> => {
				return new Promise((resolve) => {
					let body = ""
					req.on("data", (chunk) => {
						body += chunk.toString()
					})
					req.on("end", () => resolve(body))
				})
			}

			// Helper to send JSON response
			const sendJson = (data: unknown, status = 200) => {
				res.writeHead(status, { "Content-Type": "application/json" })
				res.end(JSON.stringify(data))
			}

			const sendApiError = (error: string, status = 400) => {
				sendJson({ success: false, error }, status)
			}

			// The chat needs an API key; the model lists are public.
			if (path === "/api/v1/chat/completions" && !req.headers.authorization?.startsWith("Bearer ")) {
				return sendApiError("Unauthorized", 401)
			}

			log("=== MOCK SERVER REQUEST ===")
			log("Method:", method)
			log("Path:", path)
			log("Query:", JSON.stringify(query))
			log("Headers:", JSON.stringify(req.headers))
			log("===============")

			// Route handling
			const handleRequest = async () => {
				// Try to match the route using registered endpoints
				const routeMatch = ClineApiServerMock.matchRoute(path, method)

				if (!routeMatch.matched) {
					return sendJson({ error: "Not found" }, 404)
				}

				const { baseRoute, endpoint } = routeMatch
				const controller = ClineApiServerMock.globalSharedServer!

				// Health check endpoints
				if (baseRoute === "/health") {
					if (endpoint === "/" && method === "GET") {
						return sendJson({
							status: "ok",
							timestamp: new Date().toISOString(),
						})
					}
				}

				// API v1 endpoints
				if (baseRoute === "/api/v1") {
					if (endpoint === "/ai/cline/recommended-models" && method === "GET") {
						return sendJson(E2E_MOCK_CLINE_RECOMMENDED_MODELS)
					}

					if (endpoint === "/ai/cline/models" && method === "GET") {
						return sendJson({ data: E2E_MOCK_CLINE_MODELS })
					}

					// Chat completions endpoint
					if (endpoint === "/chat/completions" && method === "POST") {
						// Spend limit check takes priority — org-enforced budget cap (429)
						if (controller.spendLimitExceeded) {
							log("Returning SPEND_LIMIT_EXCEEDED (429)")
							return sendJson(
								{
									error: {
										code: "SPEND_LIMIT_EXCEEDED",
										limit_scope: "user",
										budget_period: "daily",
										limit_usd: 20.0,
										spent_usd: 20.5,
										resets_at: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
										message: "Your daily spend limit of $20.00 has been reached.",
									},
								},
								429,
							)
						}

						const body = await readBody()
						const parsed = JSON.parse(body)
						const { messages, model = "claude-3-5-sonnet-20241022", stream = true } = parsed

						// The SDK runtime executes structured tool calls and then sends a
						// follow-up /chat/completions request containing the tool result as
						// a `role: "tool"` message. Detect that follow-up first — the
						// original "edit_request" user prompt is still present in the
						// conversation history of the follow-up request, so order matters.
						// Scope tool-result routing to the mock scenarios that issued a tool
						// call so unrelated conversations retain the default response.
						const hasToolResult =
							(body.includes("edit_request") || body.includes("powershell_background_request")) &&
							Array.isArray(messages) &&
							messages.some((m: { role?: string }) => m?.role === "tool")

						const serializedMessages = Array.isArray(messages)
							? messages.map((message) => JSON.stringify(message))
							: []
						const lastIndexIncluding = (needle: string) => {
							for (let i = serializedMessages.length - 1; i >= 0; i--) {
								if (serializedMessages[i].includes(needle)) return i
							}
							return -1
						}
						const checkpointProbeIndex = lastIndexIncluding("checkpoint_rebuild_probe")
						const checkpointFollowupIndex = lastIndexIncluding("follow-up after enabling checkpoints")
						const lastUserIndex = Array.isArray(messages)
							? messages.map((m: { role?: string }) => m?.role).lastIndexOf("user")
							: -1
						// Only the probe turn itself is held open and streams slowly; later
						// turns whose history contains the probe text answer normally.
						const isCheckpointProbeTurn = checkpointProbeIndex >= 0 && checkpointProbeIndex === lastUserIndex
						const checkpointProbeRelease = isCheckpointProbeTurn ? controller.checkpointProbeRelease : undefined
						let responseText = E2E_MOCK_API_RESPONSES.DEFAULT
						const chunkDelayMs = isCheckpointProbeTurn ? 750 : 10
						log("Checkpoint probe indices:", { checkpointFollowupIndex, checkpointProbeIndex, lastUserIndex })
						if (checkpointFollowupIndex >= 0 && checkpointFollowupIndex === lastUserIndex) {
							responseText = E2E_MOCK_API_RESPONSES.CHECKPOINT_FOLLOWUP
						} else if (isCheckpointProbeTurn) {
							responseText = E2E_MOCK_API_RESPONSES.CHECKPOINT_REBUILD_PROBE
						}
						// The hooks e2e sends "hook context probe" after its
						// UserPromptSubmit hook returned a contextModification; answer
						// according to whether the injected block made it into this
						// model request, so the test asserts injection end to end.
						// The block must follow the *latest* probe prompt: an earlier
						// turn's block stays in the conversation history, so a
						// whole-body search would report a fresh injection that never
						// happened on later turns.
						if (body.includes("hook context probe")) {
							const lastPromptIndex = lastIndexIncluding("hook context probe")
							const lastFactIndex = lastIndexIncluding("HOOK_INJECTED_FACT")
							responseText =
								lastFactIndex > lastPromptIndex
									? E2E_MOCK_API_RESPONSES.HOOK_CONTEXT_RECEIVED
									: E2E_MOCK_API_RESPONSES.HOOK_CONTEXT_MISSING
						}
						let toolCall: typeof E2E_MOCK_EDITOR_TOOL_CALL | typeof E2E_MOCK_POWERSHELL_TOOL_CALL | undefined
						log("Chat completion mock selection:", {
							isEditRequest: body.includes("edit_request"),
							isPowerShellRequest: body.includes("powershell_background_request"),
							hasToolResult,
						})
						if (hasToolResult) {
							responseText = body.includes("powershell_background_request")
								? E2E_MOCK_API_RESPONSES.POWERSHELL_REQUEST_COMPLETE
								: E2E_MOCK_API_RESPONSES.EDIT_REQUEST_COMPLETE
						} else if (body.includes("edit_request")) {
							// Stream lead-in text followed by a structured `editor` tool
							// call (OpenAI tool_calls deltas) — the only tool-call syntax
							// the SDK runtime executes.
							responseText = E2E_MOCK_API_RESPONSES.EDIT_REQUEST_LEAD_IN
							toolCall = E2E_MOCK_EDITOR_TOOL_CALL
						} else if (body.includes("powershell_background_request")) {
							responseText = E2E_MOCK_API_RESPONSES.POWERSHELL_REQUEST_LEAD_IN
							toolCall = E2E_MOCK_POWERSHELL_TOOL_CALL
						}
						const generationId = `gen_${++controller.generationCounter}_${Date.now()}`

						if (stream) {
							res.writeHead(200, {
								"Content-Type": "text/plain",
								"Cache-Control": "no-cache",
								Connection: "keep-alive",
							})

							const generationUuid = randomUUID()

							responseText += `\n\nGenerated UUID: ${generationUuid}`

							const chunks = responseText.split(" ")
							let chunkIndex = 0

							// OpenAI-format streamed tool call deltas, matching what the
							// AI SDK's openai-compatible client expects: the first delta
							// for a tool_calls index must carry `id` + `function.name`;
							// `function.arguments` accumulates as string fragments. Split
							// the arguments JSON to exercise fragment reassembly.
							const argumentsJson = toolCall ? JSON.stringify(toolCall.arguments) : ""
							const argsSplitAt = Math.floor(argumentsJson.length / 2)
							const toolCallDeltas = toolCall
								? [
										[
											{
												index: 0,
												id: toolCall.id,
												type: "function",
												function: { name: toolCall.name, arguments: "" },
											},
										],
										[
											{
												index: 0,
												function: { arguments: argumentsJson.slice(0, argsSplitAt) },
											},
										],
										[
											{
												index: 0,
												function: { arguments: argumentsJson.slice(argsSplitAt) },
											},
										],
									]
								: []
							let toolCallDeltaIndex = 0

							const sendChunk = () => {
								if (chunkIndex < chunks.length) {
									const chunk = {
										id: generationId,
										object: "chat.completion.chunk",
										created: Math.floor(Date.now() / 1000),
										model,
										choices: [
											{
												index: 0,
												delta: {
													content: chunks[chunkIndex] + (chunkIndex < chunks.length - 1 ? " " : ""),
												},
												finish_reason: null,
											},
										],
									}
									res.write(`data: ${JSON.stringify(chunk)}\n\n`)
									chunkIndex++
									if (checkpointProbeRelease && chunkIndex === 3) {
										void checkpointProbeRelease.then(sendChunk)
									} else {
										setTimeout(sendChunk, chunkDelayMs)
									}
								} else if (toolCallDeltaIndex < toolCallDeltas.length) {
									const chunk = {
										id: generationId,
										object: "chat.completion.chunk",
										created: Math.floor(Date.now() / 1000),
										model,
										choices: [
											{
												index: 0,
												delta: {
													tool_calls: toolCallDeltas[toolCallDeltaIndex],
												},
												finish_reason: null,
											},
										],
									}
									res.write(`data: ${JSON.stringify(chunk)}\n\n`)
									toolCallDeltaIndex++
									setTimeout(sendChunk, chunkDelayMs)
								} else {
									const finalChunk = {
										id: generationId,
										object: "chat.completion.chunk",
										created: Math.floor(Date.now() / 1000),
										model,
										choices: [
											{
												index: 0,
												delta: {},
												finish_reason: toolCall ? "tool_calls" : "stop",
											},
										],
										usage: {
											prompt_tokens: 140,
											completion_tokens: responseText.length,
											total_tokens: 140 + responseText.length,
											cost: (140 + responseText.length) * 0.00015,
										},
									}
									res.write(`data: ${JSON.stringify(finalChunk)}\n\n`)
									res.write("data: [DONE]\n\n")
									res.end()
								}
							}

							sendChunk()
							return
						}
						const response = {
							id: generationId,
							object: "chat.completion",
							created: Math.floor(Date.now() / 1000),
							model,
							choices: [
								{
									index: 0,
									message: {
										role: "assistant",
										content: "Hello! I'm a mock Cline API response.",
									},
									finish_reason: "stop",
								},
							],
							usage: {
								prompt_tokens: 140,
								completion_tokens: responseText.length,
								total_tokens: 140 + responseText.length,
								cost: (140 + responseText.length) * 0.00015,
							},
						}
						return sendJson(response)
					}
				}

				// Test helper endpoints
				if (baseRoute === "/.test") {
					if (endpoint === "/setSpendLimitExceeded" && method === "POST") {
						const body = await readBody()
						const { exceeded } = JSON.parse(body)
						controller.setSpendLimitExceeded(!!exceeded)
						res.writeHead(200)
						res.end()
						return
					}
				}

				// If we get here, the route was matched but not handled
				return sendJson({ error: "Endpoint not implemented" }, 500)
			}

			handleRequest().catch((err) => {
				console.error("Request handling error:", err)
				if (!res.headersSent) {
					sendApiError("Internal server error", 500)
				} else if (!res.writableEnded) {
					res.end()
				}
			})
		})

		// Initialize the controller after the server is created
		const controller = new ClineApiServerMock(server)
		ClineApiServerMock.globalSharedServer = controller

		// Track connections for proper cleanup
		server.on("connection", (socket) => {
			ClineApiServerMock.globalSockets.add(socket)
			socket.on("close", () => {
				ClineApiServerMock.globalSockets.delete(socket)
			})
		})

		await new Promise<void>((resolve, reject) => {
			server.listen(E2E_API_SERVER_PORT, (error?: Error) => {
				if (error) {
					console.error(`Failed to start server on port ${E2E_API_SERVER_PORT}:`, error)
					reject(error)
				} else {
					log(`ClineApiServerMock listening on port ${E2E_API_SERVER_PORT}`)
					resolve()
				}
			})
		})

		return controller
	}

	// Stops the global shared server
	public static async stopGlobalServer(): Promise<void> {
		if (!ClineApiServerMock.globalSharedServer) {
			return
		}

		const server = ClineApiServerMock.globalSharedServer.server

		// Clean shutdown - destroy all socket connections first
		ClineApiServerMock.globalSockets.forEach((socket) => socket.destroy())
		ClineApiServerMock.globalSockets.clear()

		await new Promise<void>((resolve, reject) => {
			server.close((err) => {
				if (err) {
					console.error("Error closing server:", err)
					reject(err)
				}
				log("Server closed successfully")
				resolve()
			})
		})

		ClineApiServerMock.globalSharedServer = null
	}
}
