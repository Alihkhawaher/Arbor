// Fork: the compaction settings (thresholdRatio, targetRatio, manualTargetRatio, fallbackWindow), realTokens, and
// the fixes from the compaction review of 2026-12-21.
import {
	estimateRequestInputTokens,
	type MessageWithMetadata,
} from "@cline/shared";
import { parseForkSettings } from "@cline/shared/storage";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionCompactionState } from "../../session/models/session-compaction";
import type {
	CoreCompactionConfig,
	CoreCompactionContext,
} from "../../types/config";
import { runBasicCompaction } from "./basic-compaction";
import {
	createCompactionStateAwarePrepareTurn,
	createContextCompactionPrepareTurn,
	resolveRealTokenFactor,
} from "./compaction";
import {
	buildSummaryMessage,
	capVerbatimUserMessages,
	createTokenEstimator,
	MAX_INPUT_UNDERESTIMATE_FACTOR,
	summarizeToolActivity,
	VERBATIM_USER_MESSAGES_CHAR_LIMIT,
} from "./compaction-shared";
import {
	mergeForkCompactionSettings,
	normalizeCompactionRatio,
	resolvePreserveRecentTokens,
} from "./fork-compaction-settings";

const llm = vi.hoisted(() => ({ createHandler: vi.fn() }));

vi.mock("@cline/llms", () => ({
	createHandlerAsync: (config: unknown) => llm.createHandler(config),
}));

beforeEach(() => {
	llm.createHandler.mockReset();
	llm.createHandler.mockImplementation(() => {
		throw new Error("no model in these tests");
	});
});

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

// Fork: the compaction review of 2026-12-21 (fork/reviews/compaction-2026-12-21.md). Cases A–E were found by
// running the engine on made-up messages; each fix has a test here.

let counter = 0;
const nextId = () => `m${++counter}`;
const tokenEstimator = createTokenEstimator();
const longText = (char: string, count = 30_000) => char.repeat(count);
const toolUse = (toolId: string): MessageWithMetadata => ({
	id: nextId(),
	role: "assistant",
	content: [
		{ type: "text", text: "working" },
		{
			type: "tool_use",
			id: toolId,
			name: "run_commands",
			input: { commands: ["ls"] },
		},
	],
});
const toolResult = (toolId: string, size = 30_000): MessageWithMetadata => ({
	id: nextId(),
	role: "user",
	content: [
		{
			type: "tool_result",
			tool_use_id: toolId,
			name: "run_commands",
			content: longText("r", size),
		},
	],
});
const toolLoop = (...ids: string[]) =>
	ids.flatMap((toolId) => [toolUse(toolId), toolResult(toolId)]);
const typedMessage = (
	text: string,
	metadata?: MessageWithMetadata["metadata"],
): MessageWithMetadata => ({
	id: nextId(),
	role: "user",
	content: [{ type: "text", text }],
	...(metadata ? { metadata } : {}),
});
// As agentic compaction builds it: with no id.
const earlierSummary = (): MessageWithMetadata =>
	buildSummaryMessage({
		summary: "GOAL: build X. DONE: a, b, c",
		fileOps: { readFiles: [], modifiedFiles: [] },
		tokensBefore: 1,
		userRunSpan: 1,
	});
const textOf = (messages: MessageWithMetadata[]) =>
	messages
		.map((message) =>
			typeof message.content === "string"
				? message.content
				: message.content
						.map((block) => (block.type === "text" ? block.text : ""))
						.join("\n"),
		)
		.join("\n");
const totalTokens = (messages: MessageWithMetadata[]) =>
	messages.reduce((total, message) => total + tokenEstimator(message), 0);

function basicContext(
	messages: MessageWithMetadata[],
	targetTokens: number,
	mode: CoreCompactionContext["mode"] = "overflow_recovery",
): CoreCompactionContext {
	return {
		agentId: "agent-1",
		conversationId: "conv-1",
		parentAgentId: null,
		iteration: 1,
		messages,
		model: { id: "local-model", provider: "openai-compatible" },
		mode,
		budget: {
			request: {
				inputTokens: totalTokens(messages),
				maxInputTokens: targetTokens * 2,
				triggerTokens: targetTokens * 1.5,
				targetTokens,
				overheadTokens: 0,
				thresholdRatio: 0.9,
				utilizationRatio: 0.9,
			},
			messages: {
				inputTokens: totalTokens(messages),
				triggerTokens: targetTokens * 1.5,
				targetTokens,
			},
		},
	};
}

/** A summariser that answers each request with `text`, then a done chunk. */
function summarizerAnswers(text: string, done: Record<string, unknown> = {}) {
	const requests: string[] = [];
	llm.createHandler.mockImplementation(() => ({
		createMessage: (
			_systemPrompt: string,
			messages: { role: string; content: string }[],
		) => {
			requests.push(String(messages[0]?.content ?? ""));
			return (async function* () {
				if (text) yield { type: "text", id: "s", text };
				yield { type: "done", id: "s", success: true, ...done };
			})();
		},
	}));
	return requests;
}

function agenticTurn(
	compaction: Partial<CoreCompactionConfig>,
	transcript: MessageWithMetadata[],
	maxInputTokens: number,
) {
	const notices: [string, Record<string, unknown> | undefined][] = [];
	const prepareTurn = createContextCompactionPrepareTurn({
		providerId: "openai-compatible",
		modelId: "local-model",
		providerConfig: {
			providerId: "openai-compatible",
			modelId: "local-model",
		} as never,
		compaction: { enabled: true, strategy: "agentic", ...compaction },
	});
	const result = prepareTurn?.({
		agentId: "agent-1",
		conversationId: "conv-1",
		parentAgentId: null,
		iteration: 1,
		abortSignal: new AbortController().signal,
		systemPrompt: "",
		tools: [],
		messages: transcript,
		apiMessages: transcript,
		model: {
			id: "local-model",
			provider: "openai-compatible",
			info: { id: "local-model", maxInputTokens },
		},
		emitStatusNotice: (message, metadata) => notices.push([message, metadata]),
	});
	return { result, notices };
}

describe("review 2026-12-21: basic compaction (cases A, B, C)", () => {
	it("A: keeps an earlier summary and the newest tool work when no typed turn is left", () => {
		const transcript = [earlierSummary(), ...toolLoop("t1", "t2", "t3")];
		const result = runBasicCompaction({
			context: basicContext(transcript, 15_000),
			estimateMessageTokens: tokenEstimator,
		});
		expect(result).toBeDefined();
		const kept = result?.messages ?? [];
		expect(kept[0]?.metadata?.kind).toBe("compaction_summary");
		expect(textOf(kept)).toContain("GOAL: build X");
		expect(totalTokens(kept)).toBeLessThan(totalTokens(transcript));
		// the newest tool call and its result survive, as a pair
		const last = kept.at(-1);
		expect(last?.role).toBe("user");
		expect(JSON.stringify(last?.content)).toContain('"tool_use_id":"t3"');
		expect(JSON.stringify(kept)).toContain('"id":"t3"');
		// the work dropped after the summary leaves a trace on it
		expect(textOf([kept[0]])).toContain("Commands ran:\nls");
	});

	it("B: keeps an earlier summary next to a later typed message", () => {
		const transcript = [
			earlierSummary(),
			...toolLoop("t4"),
			typedMessage("now also do Y"),
			...toolLoop("t5", "t6"),
		];
		const result = runBasicCompaction({
			context: basicContext(transcript, 15_000),
			estimateMessageTokens: tokenEstimator,
		});
		const text = textOf(result?.messages ?? []);
		expect(text).toContain("GOAL: build X");
		expect(text).toContain("now also do Y");
	});

	it("C: keeps a message typed while the model worked", () => {
		const steer = typedMessage("STEER: never touch the database", {
			userRunSpan: 0,
			typedMidTurn: true,
		});
		const transcript = [
			typedMessage("the task"),
			...toolLoop("t7"),
			steer,
			...toolLoop("t8", "t9"),
		];
		const result = runBasicCompaction({
			context: basicContext(transcript, 15_000),
			estimateMessageTokens: tokenEstimator,
		});
		const text = textOf(result?.messages ?? []);
		expect(text).toContain("the task");
		expect(text).toContain("STEER: never touch the database");
	});

	it("still drops other system-added user messages (userRunSpan 0, not typed)", () => {
		const reminder = typedMessage("REMINDER: call attempt_completion", {
			userRunSpan: 0,
		});
		const transcript = [
			typedMessage("the task"),
			...toolLoop("t10"),
			reminder,
			...toolLoop("t11", "t12"),
		];
		const result = runBasicCompaction({
			context: basicContext(transcript, 15_000),
			estimateMessageTokens: tokenEstimator,
		});
		expect(textOf(result?.messages ?? [])).not.toContain("REMINDER");
	});
});

describe("review 2026-12-21: agentic compaction keeps the user's words (case D)", () => {
	it("D: the summary carries every typed message verbatim, and the summariser is asked for them", async () => {
		const requests = summarizerAnswers("## Goal\nBuild X");
		const task = "the task: build X, and never use library Z";
		const transcript = [typedMessage(task), ...toolLoop("ta", "tb", "tc")];
		const { result } = agenticTurn(
			{ preserveRecentTokens: 12_000 },
			transcript,
			Math.ceil(totalTokens(transcript) / 0.95),
		);
		const compacted = (await result)?.messages ?? [];
		expect(compacted[0]?.metadata?.kind).toBe("compaction_summary");
		expect(textOf([compacted[0]])).toContain(task);
		expect(compacted[0]?.metadata?.userMessages).toEqual([task]);
		expect(requests[0]).toContain("User requirements, verbatim");
		expect(requests[0]).toContain(task);
	});

	it("carries the earlier summary's user messages into the next one", async () => {
		summarizerAnswers("## Goal\nBuild X, then Y");
		const first = typedMessage("the task: build X");
		const second = typedMessage("now also Y, in TypeScript");
		const previous = buildSummaryMessage({
			summary: "GOAL: build X",
			fileOps: { readFiles: [], modifiedFiles: [] },
			tokensBefore: 1,
			userRunSpan: 1,
			userMessages: [textOf([first])],
		});
		const transcript = [
			previous,
			second,
			...toolLoop("td"),
			typedMessage("go on"),
			...toolLoop("te", "tf"),
		];
		const { result } = agenticTurn(
			{ preserveRecentTokens: 12_000 },
			transcript,
			Math.ceil(totalTokens(transcript) / 0.95),
		);
		const summary = (await result)?.messages[0];
		expect(summary?.metadata?.userMessages).toEqual([
			"the task: build X",
			"now also Y, in TypeScript",
		]);
	});

	it("caps the verbatim messages, keeping the first and the newest", () => {
		const many = Array.from(
			{ length: 40 },
			(_, index) => `${index}:${"w".repeat(1_000)}`,
		);
		const capped = capVerbatimUserMessages(many);
		expect(capped[0]).toBe(many[0]);
		expect(capped.at(-1)).toBe(many.at(-1));
		expect(capped.join("").length).toBeLessThanOrEqual(
			VERBATIM_USER_MESSAGES_CHAR_LIMIT + 200,
		);
	});

	it("capping twice changes nothing, and the left-out notes add up", () => {
		const many = [
			"x".repeat(10_000),
			...Array.from(
				{ length: 40 },
				(_, index) => `${index}:${"w".repeat(1_000)}`,
			),
		];
		const once = capVerbatimUserMessages(many);
		expect(once[0]).toContain("...[truncated 6000 chars]");
		expect(capVerbatimUserMessages(once)).toEqual(once);
		// the next compaction adds more messages: one note, with both counts
		const again = capVerbatimUserMessages([
			...once,
			...Array.from(
				{ length: 5 },
				(_, index) => `new ${index}:${"v".repeat(1_000)}`,
			),
		]);
		const notes = again.filter((text) =>
			/earlier messages left out/.test(text),
		);
		expect(notes).toHaveLength(1);
		const before = Number(/\[(\d+)/.exec(once[1])?.[1]);
		expect(notes[0]).toBe(`[${before + 5} earlier messages left out]`);
	});
});

describe("review 2026-12-21: realTokens (case E)", () => {
	it("E: after compacting, sets the server's count against the compacted request", async () => {
		const first = typedMessage("the task");
		const long = [first, ...toolLoop("x1", "x2", "x3")];
		const short: MessageWithMetadata[] = [
			{ role: "user", content: `Compacted ${longText("s", 45_000)}` },
		];
		const estLong = estimateRequestInputTokens({
			systemPrompt: "",
			messages: long,
			tools: [],
		});
		const estShort = estimateRequestInputTokens({
			systemPrompt: "",
			messages: short,
			tools: [],
		});
		const window = Math.ceil(estLong / 0.95);
		const compact = vi.fn(() => ({ messages: short }));
		const prepareTurn = createContextCompactionPrepareTurn({
			providerId: "openai-compatible",
			modelId: "local-model",
			compaction: { enabled: true, realTokens: true, compact },
		});
		const call = (
			messages: MessageWithMetadata[],
			previousRequestInputTokens?: number,
		) =>
			prepareTurn?.({
				agentId: "agent-1",
				conversationId: "conv-1",
				parentAgentId: null,
				iteration: 1,
				abortSignal: new AbortController().signal,
				systemPrompt: "",
				tools: [],
				messages,
				apiMessages: messages,
				model: {
					id: "local-model",
					provider: "openai-compatible",
					info: { id: "local-model", maxInputTokens: window },
				},
				previousRequestInputTokens,
			});
		await call(long);
		expect(compact).toHaveBeenCalledTimes(1);
		// the next turn: the server counted the compacted request exactly as estimated, and it grew to 105%
		const grown = [
			...short,
			toolUse("y1"),
			toolResult("y1", Math.floor((window * 1.05 - estShort) * 3)),
		];
		const result = await call(grown, estShort);
		expect(result).toBeDefined();
		expect(compact).toHaveBeenCalledTimes(2);
	});

	it("tries the input count alone before adding the cached tokens", () => {
		expect(
			resolveRealTokenFactor({
				actualInputTokens: 900,
				cachedTokens: 300,
				previousEstimate: 1_000,
				maxFactor: MAX_INPUT_UNDERESTIMATE_FACTOR,
			}),
		).toBe(0.9);
	});
});

describe("review 2026-12-21: overflow recovery after an agentic summary", () => {
	it("reports nothing to compact, not the unchanged projection, when recovery removes nothing", async () => {
		const source = [typedMessage("the task"), ...toolLoop("p1")];
		const compacted = [earlierSummary(), ...source.slice(1)];
		const state = createSessionCompactionState({
			sourceMessages: source,
			compactedMessages: compacted,
			conversationId: "conv-1",
		});
		const prepareTurn = createCompactionStateAwarePrepareTurn({
			compact: async () => undefined,
			getState: () => state,
			prepareApiMessages: async (messages) => messages,
		});
		const context = {
			agentId: "agent-1",
			conversationId: "conv-1",
			parentAgentId: null,
			iteration: 1,
			abortSignal: new AbortController().signal,
			systemPrompt: "",
			tools: [],
			messages: source,
			apiMessages: source,
			model: { id: "local-model", provider: "openai-compatible" },
		};
		expect(
			await prepareTurn({ ...context, overflowRecovery: true }),
		).toBeUndefined();
		// a normal turn still gets the projection
		expect((await prepareTurn(context))?.messages[0]?.metadata?.kind).toBe(
			"compaction_summary",
		);
	});
});

describe("review 2026-12-21: a declined agentic compaction falls back to basic", () => {
	const transcript = () => [
		typedMessage("old turn"),
		...toolLoop("f1"),
		typedMessage("latest turn"),
		...toolLoop("f2", "f3"),
	];

	it.each([
		["an empty summary", "", {}],
		[
			"a cut-off summary",
			"## Goal\nBuild",
			{ incompleteReason: "max_output_tokens" },
		],
		["a failed summary", "## Goal\nBuild", { success: false }],
	])("on %s", async (_label, text, done) => {
		summarizerAnswers(text, done);
		const messages = transcript();
		const { result, notices } = agenticTurn(
			{ preserveRecentTokens: 12_000 },
			messages,
			Math.ceil(totalTokens(messages) / 0.95),
		);
		const compacted = (await result)?.messages;
		expect(compacted).toBeDefined();
		expect(
			compacted?.some((m) => m.metadata?.kind === "compaction_summary"),
		).toBe(false);
		expect(textOf(compacted ?? [])).toContain("latest turn");
		const completed = notices.find(([message]) => message === "auto-compacted");
		expect(completed?.[1]).toMatchObject({ strategy: "basic", fallback: true });
	});

	it("says why, when even basic compaction has nothing to drop", async () => {
		summarizerAnswers("");
		const { result, notices } = agenticTurn({}, [typedMessage("only")], 10);
		expect(await result).toBeUndefined();
		const skipped = notices.find(([message]) =>
			message.endsWith("compaction-skipped"),
		);
		expect(typeof skipped?.[1]?.skipReason).toBe("string");
	});
});

describe("review 2026-12-21: settings", () => {
	it("merges the fork's settings file under the session's own config", () => {
		const settings = parseForkSettings({
			cache: { realTokens: false },
			compaction: {
				thresholdRatio: 0.8,
				targetRatio: 0.5,
				fallbackWindow: 65_536,
			},
		});
		expect(
			mergeForkCompactionSettings(
				{ enabled: true, strategy: "basic", thresholdRatio: 0.7 },
				settings,
			),
		).toEqual({
			enabled: true,
			strategy: "basic",
			thresholdRatio: 0.7,
			targetRatio: 0.5,
			fallbackWindow: 65_536,
			realTokens: false,
		});
		expect(
			mergeForkCompactionSettings({ enabled: false }, settings)?.enabled,
		).toBe(false);
		expect(mergeForkCompactionSettings(undefined, settings)).toBeUndefined();
		// what VS Code already merged comes out the same
		const once = mergeForkCompactionSettings({ enabled: true }, settings);
		expect(mergeForkCompactionSettings(once, settings)).toEqual(once);
	});

	it("reads a ratio typed as a percent, and keeps it to 0.1..0.98", () => {
		expect(normalizeCompactionRatio(90)).toBe(0.9);
		expect(normalizeCompactionRatio(0.9)).toBe(0.9);
		expect(normalizeCompactionRatio(0.01)).toBe(0.1);
		expect(normalizeCompactionRatio(1)).toBe(0.98);
		expect(normalizeCompactionRatio(0)).toBeUndefined();
		expect(normalizeCompactionRatio(Number.NaN)).toBeUndefined();
	});

	it("compacts at thresholdRatio 90 as at 0.9", async () => {
		const window = Math.ceil(estimate / 0.95);
		const percent = setUp({ thresholdRatio: 90 });
		expect(await percent.run({ maxInputTokens: window })).toBeDefined();
		expect(percent.budget()?.request.thresholdRatio).toBe(0.9);
	});

	it("keeps more of the newest chat word for word on a larger window", () => {
		expect(resolvePreserveRecentTokens(undefined, 10_000)).toBe(10_000);
		expect(resolvePreserveRecentTokens(undefined, 30_000)).toBe(20_000);
		expect(resolvePreserveRecentTokens(undefined, 600_000)).toBe(300_000);
		expect(resolvePreserveRecentTokens(5_000, 600_000)).toBe(5_000);
		expect(resolvePreserveRecentTokens(0, 600_000)).toBe(0);
	});
});

describe("plain tool results (2026-12-22): edited ranges from the editor's line span", () => {
	const edit = (id: string, result: string): MessageWithMetadata[] => [
		{
			id: `a-${id}`,
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id,
					name: "editor",
					input: { path: "/repo/a.ts", old_text: "x", new_text: "y" },
				},
			],
		},
		{
			id: `u-${id}`,
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: id,
					name: "editor",
					content: JSON.stringify({
						query: "edit:/repo/a.ts",
						result,
						success: true,
					}),
				},
			],
		},
	];

	it.each([
		["Edited /repo/a.ts: lines 12-14 became lines 12-17", "/repo/a.ts:12-17"],
		["Edited /repo/a.ts: changed line 40", "/repo/a.ts:40-40"],
		["Edited /repo/a.ts: added lines 7-9", "/repo/a.ts:7-9"],
		["Edited /repo/a.ts: removed line 3", "/repo/a.ts:3-3"],
		["Edited /repo/a.ts: no change", "/repo/a.ts"],
	])("%s gives %s", (result, expected) => {
		expect(summarizeToolActivity(edit("t1", result)).editedFiles).toEqual([
			expected,
		]);
	});
});
