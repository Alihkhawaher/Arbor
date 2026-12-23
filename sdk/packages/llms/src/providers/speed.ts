import type { MetadataExtractor } from "@ai-sdk/openai-compatible";
import type { ModelSpeed } from "@cline/shared";

/** Shorter than this, or fewer tokens, and a measured speed says nothing. */
const SHORTEST_MS = 200;
const FEWEST_TOKENS = 20;

interface Timings {
	read?: number;
	write?: number;
}

/** The speeds llama.cpp and servers built on it send with an answer, in tokens a second. */
export function readTimings(chunk: unknown): Timings | undefined {
	const timings = (chunk as { timings?: Record<string, unknown> } | null)
		?.timings;
	if (!timings || typeof timings !== "object") return undefined;
	// A server that has read nothing divides by zero.
	const speed = (value: unknown) =>
		typeof value === "number" && Number.isFinite(value) && value > 0
			? value
			: undefined;
	const read = speed(timings.prompt_per_second);
	const write = speed(timings.predicted_per_second);
	if (read === undefined && write === undefined) return undefined;
	return {
		...(read === undefined ? {} : { read }),
		...(write === undefined ? {} : { write }),
	};
}

/** Hands the server's own speeds on as provider metadata, under `timings`. */
export const timingsExtractor: MetadataExtractor = {
	extractMetadata: async ({ parsedBody }) => {
		const timings = readTimings(parsedBody);
		return timings && { timings: { ...timings } };
	},
	createStreamExtractor: () => {
		let last: Timings | undefined;
		return {
			processChunk: (chunk) => {
				last = readTimings(chunk) ?? last;
			},
			buildMetadata: () => last && { timings: { ...last } },
		};
	},
};

/** How fast one answer was read and written: the server's own numbers, else measured here. */
export class SpeedMeter {
	private readonly begun: number;
	private first?: number;
	private last?: number;
	private steps = 0;
	private timings?: Timings;

	constructor(private readonly now: () => number = () => performance.now()) {
		this.begun = now();
	}

	/** Every part of the answer's stream, as the AI SDK gives it. */
	see(part: { type?: string; providerMetadata?: unknown }): void {
		if (part.type === "start-step") {
			this.steps += 1;
		} else if (part.type === "finish-step") {
			const timings = (part.providerMetadata as { timings?: Timings } | null)
				?.timings;
			if (timings && typeof timings === "object") this.timings = timings;
		} else if (part.type?.endsWith("-delta")) {
			this.last = this.now();
			this.first ??= this.last;
		}
	}

	speed(usage: {
		inputTokens?: number;
		cacheReadTokens?: number;
		outputTokens?: number;
		reasoningTokenCount?: number;
	}): ModelSpeed | undefined {
		if (this.timings) return { ...this.timings };
		// A tool the provider ran in between is in the time, but not in the tokens.
		if (this.first === undefined || this.last === undefined || this.steps > 1) {
			return undefined;
		}
		const read = perSecond(
			(usage.inputTokens ?? 0) - (usage.cacheReadTokens ?? 0),
			this.first - this.begun,
		);
		const write = perSecond(
			(usage.outputTokens ?? 0) + (usage.reasoningTokenCount ?? 0) - 1,
			this.last - this.first,
		);
		if (read === undefined && write === undefined) return undefined;
		return {
			...(read === undefined ? {} : { read }),
			...(write === undefined ? {} : { write }),
			measured: true,
		};
	}
}

function perSecond(tokens: number, ms: number): number | undefined {
	return tokens < FEWEST_TOKENS || ms < SHORTEST_MS
		? undefined
		: (tokens * 1000) / ms;
}
