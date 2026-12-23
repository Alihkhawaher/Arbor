import type { AgentEvent } from "@cline/shared";
import type { SessionAccumulatedUsage } from "../runtime/host/runtime-host";
import type { CoreSessionEvent } from "../types/events";
import type { ActiveSession } from "../types/session";
import { serializeAgentEvent } from "./session-data";
import {
	accumulateUsageTotals,
	createInitialAccumulatedUsage,
	sumUsageTotals,
} from "./usage";

export interface AgentEventContext {
	sessionId: string;
	liveSession: ActiveSession | undefined;
	usageBySession: Map<string, SessionAccumulatedUsage>;
	aggregateUsageBySession: Map<string, SessionAccumulatedUsage>;
	persistMessages: (
		sessionId: string,
		messages: unknown[],
		systemPrompt?: string,
	) => void;
	emit: (event: CoreSessionEvent) => void;
}

/** What the caller knows of the agent an event comes from, over what the event says. */
export interface AgentEventOverrides {
	teamRole?: "lead" | "teammate";
	teamAgentId?: string;
	isPrimaryAgentEvent?: boolean;
}

export function extractAgentEventMetadata(event: AgentEvent): {
	agentId?: string;
	conversationId?: string;
} {
	if (!event || typeof event !== "object") {
		return {};
	}
	const record = event as unknown as Record<string, unknown>;
	return {
		agentId: typeof record.agentId === "string" ? record.agentId : undefined,
		conversationId:
			typeof record.conversationId === "string"
				? record.conversationId
				: undefined,
	};
}

function usageDeltaFromEvent(event: Extract<AgentEvent, { type: "usage" }>) {
	return {
		inputTokens: event.inputTokens,
		outputTokens: event.outputTokens,
		cacheWriteTokens: event.cacheWriteTokens,
		cacheReadTokens: event.cacheReadTokens,
		totalCost: event.cost,
	};
}

function resolveUsageAgentKey(input: {
	isPrimaryAgentEvent: boolean;
	overrides?: AgentEventOverrides;
	eventMetadata: ReturnType<typeof extractAgentEventMetadata>;
}): string {
	const candidates = input.isPrimaryAgentEvent
		? [input.eventMetadata.agentId, input.overrides?.teamAgentId]
		: [
				input.overrides?.teamAgentId,
				input.eventMetadata.agentId,
				input.eventMetadata.conversationId,
			];
	for (const candidate of candidates) {
		const value = candidate?.trim();
		if (value) return value;
	}
	return input.isPrimaryAgentEvent ? "root" : "unknown";
}

export function handleAgentEvent(
	ctx: AgentEventContext,
	event: AgentEvent,
	overrides?: AgentEventOverrides,
): void {
	const { sessionId, liveSession, emit } = ctx;
	const isPrimaryAgentEvent = overrides?.isPrimaryAgentEvent ?? true;
	const eventMetadata = extractAgentEventMetadata(event);

	if (event.type === "usage" && liveSession?.turnUsageBaseline) {
		const usageDelta = usageDeltaFromEvent(event);
		if (isPrimaryAgentEvent) {
			liveSession.turnPrimaryUsage = accumulateUsageTotals(
				liveSession.turnPrimaryUsage ?? createInitialAccumulatedUsage(),
				usageDelta,
			);
			const mainUsage = accumulateUsageTotals(
				liveSession.turnUsageBaseline,
				liveSession.turnPrimaryUsage,
			);
			ctx.usageBySession.set(sessionId, mainUsage);
		} else {
			const agentKey = resolveUsageAgentKey({
				isPrimaryAgentEvent,
				overrides,
				eventMetadata,
			});
			const turnUsageByAgent =
				liveSession.turnUsageByAgent ??
				new Map<string, SessionAccumulatedUsage>();
			liveSession.turnUsageByAgent = turnUsageByAgent;
			turnUsageByAgent.set(
				agentKey,
				accumulateUsageTotals(
					turnUsageByAgent.get(agentKey) ?? createInitialAccumulatedUsage(),
					usageDelta,
				),
			);
		}
		const aggregateTurnUsage = accumulateUsageTotals(
			liveSession.turnPrimaryUsage ?? createInitialAccumulatedUsage(),
			sumUsageTotals(liveSession.turnUsageByAgent?.values() ?? []),
		);
		ctx.aggregateUsageBySession.set(
			sessionId,
			accumulateUsageTotals(
				liveSession.turnAggregateUsageBaseline ?? liveSession.turnUsageBaseline,
				aggregateTurnUsage,
			),
		);
	}

	if (event.type === "iteration_end" && isPrimaryAgentEvent) {
		ctx.persistMessages(
			sessionId,
			liveSession?.agent.getMessages() ?? [],
			liveSession?.config.systemPrompt,
		);
	}

	emit({
		type: "agent_event",
		payload: {
			sessionId,
			event,
			teamAgentId: overrides?.teamAgentId,
			teamRole:
				overrides !== undefined
					? (overrides.teamRole ?? (isPrimaryAgentEvent ? "lead" : undefined))
					: undefined,
		},
	});
	emit({
		type: "chunk",
		payload: {
			sessionId,
			stream: "agent",
			chunk: serializeAgentEvent(event),
			ts: Date.now(),
		},
	});
}
