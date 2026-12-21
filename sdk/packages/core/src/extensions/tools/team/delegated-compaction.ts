/**
 * Fork: compaction for subagents and teammates. Cline gave them none, so a long delegated run failed at the
 * model's window. They get the session's own compaction, with its state kept in memory (a delegated run is not
 * saved as a session): each turn starts from the compacted chat plus what came after, as the lead's does, so a
 * summary is made once and not again on every turn.
 */
import type { MessageWithMetadata } from "@cline/shared";
import type { SessionCompactionState } from "../../../session/models/session-compaction";
import type {
	CoreCompactionConfig,
	CoreSessionConfig,
} from "../../../types/config";
import {
	type ContextPipelinePrepareTurn,
	createCompactionStateAwarePrepareTurn,
	createContextCompactionPrepareTurn,
} from "../../context/compaction";

/** The part of the delegated agent that turns stored messages into what the provider is sent. */
export interface DelegatedCompactionAgent {
	prepareProviderMessagesForApi(
		messages: MessageWithMetadata[],
	): Promise<MessageWithMetadata[]>;
}

const binders = new WeakMap<
	ContextPipelinePrepareTurn,
	(agent: DelegatedCompactionAgent) => void
>();

export function createDelegatedCompactionPrepareTurn(
	config: Pick<
		CoreSessionConfig,
		| "providerConfig"
		| "providerId"
		| "modelId"
		| "apiKey"
		| "baseUrl"
		| "headers"
		| "logger"
		| "telemetry"
		| "sessionId"
	> & { compaction?: CoreCompactionConfig },
): ContextPipelinePrepareTurn | undefined {
	const compact = createContextCompactionPrepareTurn(config);
	if (!compact) {
		return undefined;
	}
	let state: SessionCompactionState | undefined;
	let agent: DelegatedCompactionAgent | undefined;
	const prepareTurn = createCompactionStateAwarePrepareTurn({
		compact,
		getState: () => state,
		// Before the agent is bound (it always is, right after it is made), the messages are estimated as stored.
		prepareApiMessages: async (messages) =>
			agent ? await agent.prepareProviderMessagesForApi(messages) : messages,
		saveState: (next) => {
			state = next;
		},
	});
	binders.set(prepareTurn, (bound) => {
		agent = bound;
	});
	return prepareTurn;
}

/** Tells a delegated agent's compaction which agent it serves. Does nothing for any other prepareTurn. */
export function bindDelegatedCompactionAgent(
	prepareTurn: unknown,
	agent: DelegatedCompactionAgent,
): void {
	if (typeof prepareTurn === "function") {
		binders.get(prepareTurn as ContextPipelinePrepareTurn)?.(agent);
	}
}
