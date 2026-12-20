// Fork: the compaction settings (thresholdRatio, targetRatio, manualTargetRatio, fallbackWindow) and realTokens.
import {
	estimateRequestInputTokens,
	type MessageWithMetadata,
} from "@cline/shared";
import { describe, expect, it, vi } from "vitest";
import type {
	CoreCompactionConfig,
	CoreCompactionContext,
} from "../../types/config";
import {
	createContextCompactionPrepareTurn,
	resolveRealTokenFactor,
} from "./compaction";
import { MAX_INPUT_UNDERESTIMATE_FACTOR } from "./compaction-shared";

vi.mock("@cline/llms", () => ({
	createHandlerAsync: () => {
		throw new Error("no model in these tests");
	},
}));

const systemPrompt = "x".repeat(6_000);
const messages: MessageWithMetadata[] = [
	{ role: "user", content: "a".repeat(600) },
	{ role: "assistant", content: "b".repeat(600) },
	{ role: "user", content: "c".repeat(600) },
];
const estimate = estimateRequestInputTokens({
	systemPrompt,
	messages,
	tools: [],
});

function setUp(
	compaction: Partial<CoreCompactionConfig>,
	options: { mode?: "auto" | "manual"; manualTargetRatio?: number } = {},
) {
	const compact = vi.fn((_context: CoreCompactionContext) => ({
		messages: [{ role: "user" as const, content: "Compacted" }],
	}));
	const prepareTurn = createContextCompactionPrepareTurn(
		{
			providerId: "openai-compatible",
			modelId: "local-model",
			compaction: { enabled: true, compact, ...compaction },
		},
		options,
	);
	const run = (
		info: { maxInputTokens?: number } | undefined,
		extra: {
			previousRequestInputTokens?: number;
			previousRequestCachedTokens?: number;
		} = {},
	) =>
		prepareTurn?.({
			agentId: "agent-1",
			conversationId: "conv-1",
			parentAgentId: null,
			iteration: 1,
			abortSignal: new AbortController().signal,
			systemPrompt,
			tools: [],
			messages,
			apiMessages: messages,
			model: {
				id: "local-model",
				provider: "openai-compatible",
				info: info && { id: "local-model", ...info },
			},
			...extra,
		});
	const budget = () => compact.mock.calls.at(-1)?.[0].budget;
	return { compact, run, budget };
}

describe("compaction settings", () => {
	it("compacts a model with no window by fallbackWindow", async () => {
		const without = setUp({});
		expect(await without.run(undefined)).toBeUndefined();
		const window = Math.floor(estimate / 0.95);
		const withFallback = setUp({ fallbackWindow: window });
		expect(await withFallback.run(undefined)).toBeDefined();
		expect(withFallback.budget()?.request.maxInputTokens).toBe(window);
	});

	it("compacts at thresholdRatio of the window", async () => {
		const window = Math.ceil(estimate / 0.6);
		const own = setUp({});
		expect(await own.run({ maxInputTokens: window })).toBeUndefined();
		const early = setUp({ thresholdRatio: 0.5 });
		expect(await early.run({ maxInputTokens: window })).toBeDefined();
		expect(early.budget()?.request.thresholdRatio).toBe(0.5);
		expect(early.budget()?.request.triggerTokens).toBe(window * 0.5);
	});

	it("cuts down to targetRatio of the trigger point", async () => {
		const window = Math.ceil(estimate / 0.6);
		const { run, budget } = setUp({ thresholdRatio: 0.5, targetRatio: 0.3 });
		await run({ maxInputTokens: window });
		expect(budget()?.request.targetTokens).toBe(Math.floor(window * 0.5 * 0.3));
	});

	it("takes manualTargetRatio from the settings over the caller's", async () => {
		const own = setUp({}, { mode: "manual", manualTargetRatio: 0.5 });
		await own.run({ maxInputTokens: 1_000_000 });
		const set = setUp(
			{ manualTargetRatio: 0.2 },
			{ mode: "manual", manualTargetRatio: 0.5 },
		);
		await set.run({ maxInputTokens: 1_000_000 });
		const ownTarget = own.budget()?.messages.targetTokens ?? 0;
		const setTarget = set.budget()?.messages.targetTokens ?? 0;
		expect(setTarget).toBeLessThan(ownTarget);
		expect(setTarget / ownTarget).toBeCloseTo(0.4, 1);
	});
});

describe("realTokens", () => {
	// The server counts the previous request (the same messages here) as three quarters of the guess: a tokenizer
	// with about 4 characters a token, where the guess takes 3.
	const real = Math.round(estimate * 0.75);

	// A request at 95% of the window by the guess, so Cline compacts it; by the server's count it is at 71%.
	const window = Math.ceil(estimate / 0.95);
	const big = 10 * window;

	async function secondRequest(compaction: Partial<CoreCompactionConfig>) {
		const t = setUp(compaction);
		// the first request of the conversation: its guess is remembered
		await t.run({ maxInputTokens: big });
		await t.run(
			{ maxInputTokens: window },
			{ previousRequestInputTokens: real },
		);
		return t;
	}

	it("lets the window grow when the server counts fewer tokens than the guess", async () => {
		const { compact } = await secondRequest({ realTokens: true });
		expect(compact).not.toHaveBeenCalled();
		// with the threshold set below the request, the budget shows the corrected window
		const shown = await secondRequest({
			realTokens: true,
			thresholdRatio: 0.1,
		});
		expect(shown.budget()?.request.maxInputTokens).toBeCloseTo(
			window / (real / estimate),
			3,
		);
	});

	it("is Cline's own rule when off: the guess is only ever corrected upwards", async () => {
		const { compact, budget } = await secondRequest({});
		expect(compact).toHaveBeenCalledTimes(1);
		expect(budget()?.request.maxInputTokens).toBe(window);
	});

	it("uses the count with its cached tokens when that fits, else the count alone", () => {
		expect(
			resolveRealTokenFactor({
				actualInputTokens: 200,
				cachedTokens: 600,
				previousEstimate: 1_000,
				maxFactor: MAX_INPUT_UNDERESTIMATE_FACTOR,
			}),
		).toBe(0.8);
		expect(
			resolveRealTokenFactor({
				actualInputTokens: 800,
				cachedTokens: 700,
				previousEstimate: 1_000,
				maxFactor: MAX_INPUT_UNDERESTIMATE_FACTOR,
			}),
		).toBe(0.8);
	});

	it("leaves Cline's rule to counts that don't fit, or that are missing", () => {
		for (const [actual, previous] of [
			[100, 1_000],
			[2_000, 1_000],
			[0, 1_000],
			[800, 0],
		]) {
			expect(
				resolveRealTokenFactor({
					actualInputTokens: actual,
					cachedTokens: 0,
					previousEstimate: previous,
					maxFactor: MAX_INPUT_UNDERESTIMATE_FACTOR,
				}),
			).toBeUndefined();
		}
	});
});
