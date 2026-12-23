/** What a provider's own list leaves out about the big families, from its pages of models and prices, December 2026. */

import type { ModelInfo } from "../api";

const M = 1_000_000;
const GPT = 1_050_000;

/**
 * Provider, beginning of the model's name, its window and longest answer in tokens, and dollars for a million tokens: prompt,
 * prompt from the cache, answer. The first that fits is taken. Where a price changes with the hour or the
 * prompt's length, it is the lower one; `priceAt` knows the higher.
 */
const KNOWN: [string, string, number, number, number, number, number][] = [
	["anthropic", "claude-fable-5-2", M, 128_000, 8, 0.2, 40],
	["anthropic", "claude-fable-5-1", M, 128_000, 10, 0.25, 50],
	["anthropic", "claude-fable-5", M, 128_000, 10, 1, 50],
	["anthropic", "claude-opus-5-6", M, 128_000, 4, 0.2, 20],
	["anthropic", "claude-opus-5-5", M, 128_000, 4, 0.2, 20],
	["anthropic", "claude-opus-4-5", 200_000, 64_000, 5, 0.5, 25],
	["anthropic", "claude-opus-4-1", 200_000, 32_000, 15, 1.5, 75], // Only in the clouds, as the next one.
	["anthropic", "claude-opus-4@", 200_000, 32_000, 15, 1.5, 75],
	["anthropic", "claude-opus-4-2", 200_000, 32_000, 15, 1.5, 75],
	["anthropic", "claude-opus", M, 128_000, 5, 0.5, 25],
	["anthropic", "claude-sonnet-5-6", M, 128_000, 2, 0.1, 10],
	["anthropic", "claude-sonnet-5-5", M, 128_000, 2, 0.1, 10],
	["anthropic", "claude-sonnet-5", M, 128_000, 2, 0.2, 10],
	["anthropic", "claude-sonnet-4-6", M, 128_000, 3, 0.3, 15],
	["anthropic", "claude-sonnet-4", 200_000, 64_000, 3, 0.3, 15], // 4.5 and 4, only in the clouds.
	["anthropic", "claude-haiku-5-5", M, 128_000, 0.1, 0.01, 0.5],
	["anthropic", "claude-haiku-4-5", 200_000, 64_000, 1, 0.1, 5],
	["openai", "gpt-6.3-astra", GPT, 128_000, 8, 0.4, 40],
	["openai", "gpt-6.2-astra", GPT, 128_000, 8, 0.4, 40],
	["openai", "gpt-6.2-sol", GPT, 128_000, 2, 0.1, 10],
	["openai", "gpt-6.1-sol", GPT, 128_000, 2, 0.1, 10],
	["openai", "gpt-6.1-terra", GPT, 128_000, 1, 0.05, 5],
	["openai", "gpt-6-astra", GPT, 128_000, 10, 1, 50],
	["openai", "gpt-6-sol", GPT, 128_000, 2, 0.2, 10],
	["openai", "gpt-6-luna", GPT, 128_000, 0.1, 0.01, 0.5],
	["openai", "gpt-5.6-sol", GPT, 128_000, 5, 0.5, 30],
	["openai", "gpt-5.6-terra", GPT, 128_000, 2, 0.2, 12],
	["openai", "gpt-5.6-luna", GPT, 128_000, 0.2, 0.02, 1.2],
	["openai", "gpt-5.5", GPT, 128_000, 5, 0.5, 30],
	["openai", "gpt-5.4-mini", 400_000, 128_000, 0.75, 0.075, 4.5],
	["openai", "gpt-5.4-nano", 400_000, 128_000, 0.2, 0.02, 1.25],
	["openai", "gpt-5.4", GPT, 128_000, 2.5, 0.25, 15],
	["gemini", "gemini-4-carbon", 0, 0, 4, 0.2, 20],
	["gemini", "gemini-4-neon", 0, 0, 3, 0.15, 15],
	["gemini", "gemini-4-hydrogen", 0, 0, 1.5, 0.075, 7.5],
	["gemini", "gemini-helium", 0, 0, 1.5, 0.075, 7.5],
	["gemini", "gemini-3.8-flash", 0, 0, 0.75, 0.075, 3.75],
	["gemini", "gemini-3.6-flash", 0, 0, 0.75, 0.075, 3.75],
	["gemini", "gemini-3.5-flash-lite", 0, 0, 0.3, 0.03, 2.5],
	["gemini", "gemini-3.1-pro", 0, 0, 2, 0.2, 12],
	["gemini", "gemini-3.1-flash-lite", 0, 0, 0.25, 0.025, 1.5],
	["gemini", "gemini-3-flash", 0, 0, 0.5, 0.05, 3],
	["gemini", "gemini-2.5-flash-lite", 0, 0, 0.1, 0.01, 0.4],
	["deepseek", "deepseek-flash", M, 384_000, 0.15, 0.003, 0.6],
	["deepseek", "deepseek-v4-pro", M, 384_000, 0.66, 0.022, 1.98],
	["xai", "grok-4.7", 500_000, 0, 2, 0.5, 6],
	["xai", "grok-4.6", 500_000, 0, 2, 0.5, 6],
	["xai", "grok-4.5", 500_000, 0, 2, 0.3, 6],
	["xai", "grok-4.3", M, 0, 1.25, 0.2, 2.5],
	["xai", "grok-4.20", M, 0, 1.25, 0.2, 2.5],
	["zai", "glm-5.4", M, 131_072, 1.4, 0.26, 4.4],
	["zai", "glm-5.2", 0, 131_072, 1.4, 0.26, 4.4],
	["zai", "glm-5.1", 0, 131_072, 1.4, 0.26, 4.4],
	["minimax", "minimax-m4-highspeed", M, 0, 1.6, 0.1, 6.2],
	["minimax", "minimax-m4", M, 256_000, 0.8, 0.05, 3.1],
	["minimax", "minimax-m3", M, 0, 0.3, 0.06, 1.2],
	["mistral", "mistral-large-4", M, 0, 0.7, 0.07, 2.1],
	["mistral", "mistral-5-flash", M, 256_000, 0.21, 0.025, 0.6],
	["moonshot", "kimi-k3.1-pro", M, 0, 2, 0.2, 10],
	["qwen", "qwen4-max", M, 131_072, 1.5, 0.075, 4.5],
	["stepfun", "step-5", M, 65_536, 1, 0.1, 2.7],
];

/** Provider, beginning of the name, and how many times the price a request costs whose prompt has more tokens than this. */
const LONGER: [string, string, number, number][] = [["anthropic", "claude-haiku-5-5", 100_000, 5]];

export function priceAt(provider: string, { id, price }: ModelInfo, tokens: number): ModelInfo["price"] {
	const times = LONGER.find(([maker, start, above]) => maker === provider && id.startsWith(start) && tokens > above)?.[3];
	return price && times ? { prompt: price.prompt * times, cached: price.cached * times, written: price.written * times } : price;
}

/** What each maker's models take, where its list doesn't say. */
const TAKES: [RegExp, ModelInfo["takes"]][] = [
	[/claude-/, ["image", "pdf"]],
	[/gemini-/, ["image", "audio", "video", "pdf"]],
	[/^(gpt-[4-9](?!.*oss)|o[1-9])/, ["image", "pdf"]],
	[/^grok-/, ["image"]],
];

/** Fills in only what the server didn't say. In a cloud a model has the same window, but each cloud its own price. */
export function complete(provider: string, model: ModelInfo) {
	const id = model.id.toLowerCase();
	const name = id.slice(Math.max(0, id.indexOf("claude-")));
	const known = KNOWN.find(([maker, start]) => name.startsWith(start)
		&& (maker === provider || (maker === "anthropic" && /^(bedrock|vertex)$/.test(provider))));
	if (["anthropic", "openai", "gemini", "xai", "bedrock", "vertex", "azure"].includes(provider) && !model.takes.length) {
		model.takes = [...(TAKES.find(([names]) => names.test(name))?.[1] ?? [])];
	}
	if (!known) return;
	const [maker, , context, most, prompt, cached, written] = known;
	model.context ||= context;
	model.maxOutput ||= most;
	if (maker === provider) model.price ??= { prompt, cached, written };
}
