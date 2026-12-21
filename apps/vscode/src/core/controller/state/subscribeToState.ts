import { EmptyRequest } from "@shared/proto/cline/common"
import { State } from "@shared/proto/cline/state"
import { telemetryService } from "@/services/telemetry"
import { ExtensionState } from "@/shared/ExtensionMessage"
import { encodeStatePost, MessageDeltaTracker } from "@/shared/fork-message-delta"
import { Logger } from "@/shared/services/Logger"
import { getRequestRegistry, isStreamFor, StreamingResponseHandler } from "../grpc-handler"
import { Controller } from "../index"

// Keep track of active state subscriptions
const activeStateSubscriptions = new Set<StreamingResponseHandler<State>>()

/** Fork: what each page was last sent of the chat (`fork-message-delta.ts`). */
const messageTrackers = new WeakMap<StreamingResponseHandler<State>, MessageDeltaTracker>()
function trackerFor(stream: StreamingResponseHandler<State>): MessageDeltaTracker {
	let tracker = messageTrackers.get(stream)
	if (!tracker) {
		tracker = new MessageDeltaTracker()
		messageTrackers.set(stream, tracker)
	}
	return tracker
}

/**
 * Subscribe to state updates
 * @param controller The controller instance
 * @param request The empty request
 * @param responseStream The streaming response handler
 * @param requestId The ID of the request (passed by the gRPC handler)
 */
export async function subscribeToState(
	controller: Controller,
	_request: EmptyRequest,
	responseStream: StreamingResponseHandler<State>,
	requestId?: string,
): Promise<void> {
	// Add this subscription to the active subscriptions
	activeStateSubscriptions.add(responseStream)

	// Register cleanup when the connection is closed
	const cleanup = () => {
		activeStateSubscriptions.delete(responseStream)
	}

	// Register the cleanup function with the request registry if we have a requestId
	if (requestId) {
		getRequestRegistry().registerRequest(requestId, cleanup, { type: "state_subscription" }, responseStream)
	}

	// Send the initial state
	const initialState = await controller.getStateToPostToWebview()
	// Fork: whole the first time; later posts to this page carry only what changed.
	const initialStateJson = encodeStatePost(initialState, trackerFor(responseStream))

	recordStateSizeTelemetry(Buffer.byteLength(initialStateJson, "utf8"))

	try {
		await responseStream(
			{
				stateJson: initialStateJson,
			},
			false, // Not the last message
		)
	} catch (error) {
		Logger.error("Error sending initial state:", error)
		activeStateSubscriptions.delete(responseStream)
	}
}

/** Fork: whether a page listens, so a session without a tab builds no state for nobody. */
export function hasStateSubscribers(controller: Controller): boolean {
	return [...activeStateSubscriptions].some((stream) => isStreamFor(stream, controller))
}

/**
 * Send a state update to all active subscribers
 * @param state The state to send
 */
export async function sendStateUpdate(state: ExtensionState, controller?: Controller): Promise<void> {
	// FIRE-AND-FORGET: do not await delivery to the webview (it may be hidden/reloaded/closed
	// and postMessage can hang or resolve false). The webview reconciles convergently from
	// whatever state snapshots it receives, gated by stateVersion/epoch.
	for (const responseStream of activeStateSubscriptions) {
		if (!isStreamFor(responseStream, controller)) {
			continue
		}
		// Fork: each page gets only the chat messages that changed since its last post.
		let stateJson: string
		try {
			stateJson = encodeStatePost(state, trackerFor(responseStream))
		} catch (error) {
			Logger.error("Error serializing state update:", error)
			continue
		}
		recordStateSizeTelemetry(Buffer.byteLength(stateJson, "utf8"))
		responseStream(
			{
				stateJson,
			},
			false, // Not the last message
		).catch((error) => {
			Logger.error("Error sending state update:", error)
			activeStateSubscriptions.delete(responseStream)
		})
	}
}

function recordStateSizeTelemetry(sizeBytes: number): void {
	telemetryService.captureGrpcResponseSize(sizeBytes, "cline.StateService", "subscribeToState")
}
