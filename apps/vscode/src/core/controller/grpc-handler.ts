import { Controller } from "@core/controller/index"
import { serviceHandlers } from "@generated/hosts/vscode/protobus-services"
import { GrpcRecorderBuilder } from "@/core/controller/grpc-recorder/grpc-recorder.builder"
import { GrpcRequestRegistry } from "@/core/controller/grpc-request-registry"
import { ExtensionMessage } from "@/shared/ExtensionMessage"
import { Logger } from "@/shared/services/Logger"
import { GrpcCancel, GrpcRequest } from "@/shared/WebviewMessage"

/**
 * Type definition for a streaming response handler
 */
export type StreamingResponseHandler<TResponse> = (
	response: TResponse,
	isLast?: boolean,
	sequenceNumber?: number,
) => Promise<void>

/**
 * Fork: a tab per session. Which controller's page opened a stream, so an event goes to that page only.
 * A stream nobody registered (tests, other hosts) gets every event, as before.
 */
const streamOwners = new WeakMap<object, Controller>()
const openedStreams = new WeakMap<Controller, Map<string, string>>()
const streamWaiters = new Set<() => void>()

/** Whether an event of this controller is for the stream; without a controller it is for every stream. */
export function isStreamFor(responseStream: object, controller: Controller | undefined): boolean {
	const owner = streamOwners.get(responseStream)
	return !controller || !owner || owner === controller
}

/** Waits until a controller's page listens to a stream (a new tab needs a moment to load). False when it doesn't in time. */
export async function waitForStream(controller: Controller, method: string, timeoutMs = 15_000): Promise<boolean> {
	const isOpen = () => [...(openedStreams.get(controller)?.values() ?? [])].includes(method)
	const deadline = Date.now() + timeoutMs
	while (!isOpen()) {
		const left = deadline - Date.now()
		if (left <= 0) {
			return false
		}
		await new Promise<void>((resolve) => {
			const done = () => {
				clearTimeout(timer)
				streamWaiters.delete(done)
				resolve()
			}
			const timer = setTimeout(done, left)
			streamWaiters.add(done)
		})
	}
	return true
}

/** Closes every stream of a controller's page (its tab was closed or shows another controller now). */
export function closeStreamsOf(controller: Controller): void {
	for (const requestId of openedStreams.get(controller)?.keys() ?? []) {
		requestRegistry.cancelRequest(requestId)
	}
	openedStreams.delete(controller)
}

export type PostMessageToWebview = (message: ExtensionMessage) => Thenable<boolean | undefined>

/**
 * Creates a middleware wrapper for recording gRPC requests and responses
 */
function withRecordingMiddleware(postMessage: PostMessageToWebview, controller: Controller): PostMessageToWebview {
	return async (response: ExtensionMessage) => {
		if (response?.grpc_response) {
			try {
				GrpcRecorderBuilder.getRecorder(controller).recordResponse(
					response.grpc_response.request_id,
					response.grpc_response,
				)
			} catch (e) {
				Logger.warn("Failed to record gRPC response:", e)
			}
		}
		return postMessage(response)
	}
}

/**
 * Records gRPC request with error handling
 */
function recordRequest(request: GrpcRequest, controller: Controller): void {
	try {
		GrpcRecorderBuilder.getRecorder(controller).recordRequest(request)
	} catch (e) {
		Logger.warn("Failed to record gRPC request:", e)
	}
}

/**
 * Handles a gRPC request from the webview.
 */
export async function handleGrpcRequest(
	controller: Controller,
	postMessageToWebview: PostMessageToWebview,
	request: GrpcRequest,
): Promise<void> {
	recordRequest(request, controller)

	// Create recording middleware wrapper
	const postMessageWithRecording = withRecordingMiddleware(postMessageToWebview, controller)

	if (request.is_streaming) {
		await handleStreamingRequest(controller, postMessageWithRecording, request)
	} else {
		await handleUnaryRequest(controller, postMessageWithRecording, request)
	}
}

/**
 * Handles a gRPC unary request from the webview.
 *
 * Calls the handler using the service and method name, and then posts the result back to the webview.
 */
async function handleUnaryRequest(
	controller: Controller,
	postMessageToWebview: PostMessageToWebview,
	request: GrpcRequest,
): Promise<void> {
	try {
		// Get the service handler from the config
		const handler = getHandler(request.service, request.method)
		// Handle unary request
		const response = await handler(controller, request.message)
		// Send response to the webview
		await postMessageToWebview({
			type: "grpc_response",
			grpc_response: {
				message: response,
				request_id: request.request_id,
			},
		})
	} catch (error) {
		// Send error response
		Logger.log("Protobus error:", error)
		await postMessageToWebview({
			type: "grpc_response",
			grpc_response: {
				error: error instanceof Error ? error.message : String(error),
				request_id: request.request_id,
				is_streaming: false,
			},
		})
	}
}

/**
 * Handle a streaming gRPC request from the webview.
 *
 * Calls the handler using the service and method name, and creates a streaming response handler
 * which posts results back to the webview.
 */
async function handleStreamingRequest(
	controller: Controller,
	postMessageToWebview: PostMessageToWebview,
	request: GrpcRequest,
): Promise<void> {
	// Create a response stream function
	const responseStream: StreamingResponseHandler<any> = async (
		response: any,
		isLast: boolean = false,
		sequenceNumber?: number,
	) => {
		await postMessageToWebview({
			type: "grpc_response",
			grpc_response: {
				message: response,
				request_id: request.request_id,
				is_streaming: !isLast,
				sequence_number: sequenceNumber,
			},
		})
	}

	streamOwners.set(responseStream, controller)

	try {
		// Get the service handler from the config
		const handler = getHandler(request.service, request.method)
		const opened = openedStreams.get(controller) ?? new Map<string, string>()
		opened.set(request.request_id, request.method)
		openedStreams.set(controller, opened)

		// Handle streaming request and pass the requestId to all streaming handlers
		const handled = handler(controller, request.message, responseStream, request.request_id)
		// A handler subscribes before its first await, so whoever waits for the stream can go on.
		for (const waiter of [...streamWaiters]) {
			waiter()
		}
		await handled

		// Don't send a final message here - the stream should stay open for future updates
		// The stream will be closed when the client disconnects or when the service explicitly ends it
	} catch (error) {
		// Send error response
		Logger.log("Protobus error:", error)
		await postMessageToWebview({
			type: "grpc_response",
			grpc_response: {
				error: error instanceof Error ? error.message : String(error),
				request_id: request.request_id,
				is_streaming: false,
			},
		})
	}
}

/**
 * Handles a gRPC request cancellation from the webview.
 * @param controller The controller instance
 * @param request The cancellation request
 */
export async function handleGrpcRequestCancel(postMessageToWebview: PostMessageToWebview, request: GrpcCancel) {
	const cancelled = requestRegistry.cancelRequest(request.request_id)

	if (cancelled) {
		// Send a cancellation confirmation
		await postMessageToWebview({
			type: "grpc_response",
			grpc_response: {
				message: { cancelled: true },
				request_id: request.request_id,
				is_streaming: false,
			},
		})
	} else {
		Logger.log(`[DEBUG] Request not found for cancellation: ${request.request_id}`)
	}
}

// Registry to track active gRPC requests and their cleanup functions
const requestRegistry = new GrpcRequestRegistry()

/**
 * Get the request registry instance
 * This allows other parts of the code to access the registry
 */
export function getRequestRegistry(): GrpcRequestRegistry {
	return requestRegistry
}

function getHandler(serviceName: string, methodName: string): any {
	// Get the service handler from the config
	const serviceConfig = serviceHandlers[serviceName]
	if (!serviceConfig) {
		throw new Error(`Unknown service: ${serviceName}`)
	}
	const handler = serviceConfig[methodName]
	if (!handler) {
		throw new Error(`Unknown rpc: ${serviceName}.${methodName}`)
	}
	return handler
}
