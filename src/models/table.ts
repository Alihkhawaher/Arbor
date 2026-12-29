/** Every provider Arbor knows by name. What one needs beyond its format stands in its line, never in an `if` elsewhere. */

import type { KnownProvider, ModelInfo, Provider, ProviderField, Thinking } from "../api";
import type { Json } from "./common";
import type { Limits } from "./files";
import { geminiLevels } from "./gemini";
import { claudeLevels, claudeOf } from "./messages";

/**
 * "chat": OpenAI's chat completions; "responses": its responses; "messages": Anthropic's; "gemini": Google's. "bedrock" is
 * Anthropic's in Amazon's frames, and "vertex" Google's cloud: Anthropic's for a Claude, Google's for all others. "program": no
 * server, but the user's own Claude Code (`plan.ts`).
 */
export type Format = "chat" | "responses" | "messages" | "gemini" | "bedrock" | "vertex" | "program";

export interface Line {
	id: string;
	name: string;
	about: string;
	base: string; // `{region}` stands for what the user gives in the field of that name. Empty: only the user knows it.
	format: Format;
	mend?: (address: string) => string; // What is written differently in some addresses, once the fields are in them.
	local?: boolean; // Its key may be missing.
	keyPage?: string;
	plan?: string; // As in `KnownProvider`.
	keyLabel?: string; // For what isn't a key as others are.
	keyHelp?: string;
	keyless?: boolean; // There is another way than the key; the format knows it.
	fields?: ProviderField[]; // Besides the address and the key.
	/** The header the key stands in alone. Without it: `Authorization: Bearer`. "aws" and "google" sign in their own way. */
	auth?: string;
	headers?: Record<string, string>; // Sent with every request.
	accept?: string;
	list?: string; // Where the list of models is, from the server's root. Without it: `/models` under the address.
	skip?: RegExp; // Models of its list that it serves in another way than this.
	session?: string; // The field for the session's id, for servers that find their cache by it.
	sessionHeader?: string; // The same as a header.
	/** How thinking is asked for: the first that fits the model's name. In "messages": no Claude, but it thinks as newer ones do. */
	think?: [name: RegExp, way: Way, words: Words][];
	extra?: Json; // Fields of every request.
	files?: Partial<Limits>; // What it takes less of than most do.
	claudePicture?: number; // Bytes of one picture for a Claude, where that is less than at Anthropic.

	// Only for "chat".
	llama?: "yes" | "ask"; // llama.cpp, or it may be one: asked, as others may refuse a request with fields they don't know.
	maxOutput?: string; // The field for the longest answer, when it isn't "max_tokens".
	forClaude?: Json; // Fields of every request to a Claude.
	/** Models whose chat template begins the thinking, where a server may leave it in the text: only its end comes, `</think>`. */
	opens?: RegExp;
	echo?: string; // Refuses an earlier answer without this field; one of another model gets it empty.
	countsUnasked?: boolean; // Refuses `stream_options`, and gives its numbers all the same.
	mistral?: boolean; // Gives thinking as a part of the content, wants it back there, and has its own rule for ids.
	details?: boolean; // Gives thinking in signed or sealed pieces (`reasoning_details`) and wants them back.

	// Only for "messages" and the clouds.
	most?: number; // The longest answer to ask for where the model's own isn't known: the format wants a number.
	eager?: boolean; // Its tools take `eager_input_streaming`: the arguments of a call come as they are written.
}

/** The server's word for each level a model knows; an empty one isn't sent. */
type Words = Partial<Record<Thinking, string>>;
type Way = (on: boolean, word: string) => Json;

const extended = (word: string) => (word ? { reasoning_effort: word } : {});
const effort: Way = (_, word) => extended(word);
const reasoning: Way = (_, word) => ({ reasoning: { effort: word } });
const enabled: Way = (on, word) => ({ reasoning: { enabled: on }, ...extended(word) });
const thinking: Way = (on, word) => ({ thinking: { type: on ? "enabled" : "disabled" }, ...extended(word) });
const flag: Way = (on, word) => ({ enable_thinking: on, ...extended(word) });

const LEVELS: Words = { off: "none", low: "low", medium: "medium", high: "high" };
const { off: _, ...ALWAYS } = LEVELS; // For models that always think.
const TO_MAX: Words = { low: "low", high: "high", max: "max" }; // For those that know only these three steps.
const SWITCH: Words = { off: "", high: "" }; // On or off, and nothing between.

export const KEY = "key";
/** Of a subscription: what to do when it is paid beside the plan. */
export const BEYOND = "beyond";
export const GO_ON = "Go on";
const field = (key: string, label: string, help: string, more: Partial<ProviderField> = {}): ProviderField =>
	({ key, label, help, default: "", required: true, secret: false, choices: [], ...more });

const TO_XHIGH: Words = { ...ALWAYS, max: "xhigh" };

const EFFORT: Line["think"] = [[/gpt-oss/, effort, ALWAYS], [/./, effort, LEVELS]]; // OpenAI's open models always think.

const COMPLETION = "max_completion_tokens"; // Newer servers have renamed the field, as thinking counts too.
const CLAUDE = { format: "messages", auth: "x-api-key", headers: { "anthropic-version": "2023-06-01" } } as const;
const GPT = {
	format: "responses", session: "prompt_cache_key",
	think: [
		[/codex|gpt-5(?!\.)|^o\d/, reasoning, ALWAYS], [/gpt-5\.1/, reasoning, LEVELS],
			[/gpt-5\.[245]/, reasoning, { ...LEVELS, max: "xhigh" }],
		[/gpt-(5\.6|6-sol|6-luna|6\.1-terra)/, reasoning, { ...LEVELS, max: "max" }], [/./, reasoning, { ...ALWAYS, max: "max" }],
	],
} satisfies Partial<Line>;
const TO_XHIGH_4: Words = { off: "none", low: "low", high: "high", max: "xhigh" };
const ON_OFF: Words = { off: "none", high: "high" };

/** What the makers say of their models, for the servers that have models of many and don't say it themselves. The first that fits. */
const MAKERS: [name: RegExp, words: Words][] = [
	[/gpt-oss|mistral-large|step-3(?!\.5)/, ALWAYS],
	// These always think, and the next ones never do.
	[/qwq|-r1|thinking|reasoning|magistral|minimax-m2|kimi-k2(?!\.[5-9])/, {}],
	[/llama-?[23]|gemma-?[23](?!\d)|phi-?[34]|qwen-?2|qwen-?3-coder|codestral|devstral|ministral|mixtral|mistral-(7b|nemo)|gpt-[34]/, {}],
	[/mistral-(medium|small)/, ON_OFF], [/step-3\.5/, { low: "low", high: "high" }],
	[/glm-5\.[34]|kimi-k3/, TO_MAX], [/glm-5\.2|deepseek-(v4|flash)/, { off: "none", ...TO_MAX }],
	[/qwen-?4/, TO_XHIGH_4], [/minimax-m3(?!\.)/, ON_OFF], [/minimax/, { ...ALWAYS, max: "max" }],
	[/qwen-?3|glm-|kimi|gemma-?[4-9]|nemotron|deepseek/, ON_OFF],
];

const OWN = { format: "chat", local: true, llama: "ask" } as const;
const OPENS = /qwq|qwen3.*thinking/i; // Their cards say so; vLLM without a parser for thinking gives the text as it is.
const AWS_REGION = field("region", "Region", "The AWS region to use, such as us-east-1", { default: "us-east-1" });

const KIMI = {
	format: "chat", session: "prompt_cache_key", maxOutput: COMPLETION, echo: "reasoning_content",
	think: [[/kimi-k3/, effort, TO_MAX], [/./, thinking, SWITCH]],
} satisfies Partial<Line>;
const GLM = {
	format: "chat", extra: { tool_stream: true }, // Without it a call comes only when it is whole.
	think: [[/glm-5\.[34]/, effort, TO_MAX], [/glm-5\.2/, thinking, { off: "", ...TO_MAX }], [/./, thinking, SWITCH]],
} satisfies Partial<Line>;
const QWEN = {
	about: "Qwen and others, from Alibaba Cloud", format: "chat", maxOutput: COMPLETION,
	think: [[/qwen-?4/, effort, TO_XHIGH_4], [/./, flag, SWITCH]],
	keyPage: "https://modelstudio.console.alibabacloud.com/cn-beijing/settings/api-key",
} satisfies Partial<Line>;
const ARK = {
	format: "chat", maxOutput: COMPLETION, think: [[/kimi-k3/, effort, TO_MAX], [/./, thinking, { ...ALWAYS, off: "" }]],
} satisfies Partial<Line>;

/** The formats a server of the user's own can speak, by the words of the settings. */
const FORMATS: Record<string, Partial<Line>> = {
	"OpenAI chat": {}, "OpenAI responses": { format: "responses", think: [[/./, reasoning, LEVELS]] }, "Anthropic messages": CLAUDE,
	"Google Gemini": { format: "gemini", auth: "x-goog-api-key" },
};

const TABLE: Line[] = [
	{
		id: "omni", name: "Omni Server", about: "Chat, pictures, speech and video behind one address of your own",
		base: "http://localhost:8080/v1", ...OWN,
	},
	{
		id: "llamacpp", name: "llama.cpp", about: "llama-server on your own computer or network", base: "http://localhost:8080/v1",
		...OWN, llama: "yes",
	},
	{
		id: "lmstudio", name: "LM Studio", about: "LM Studio's server on your own computer or network",
		base: "http://localhost:1234/v1", format: "chat", local: true, list: "/api/v1/models",
	},
	{
		id: "ollama", name: "Ollama",
		about: "Ollama on your own computer or network. Set its context length to 64000 or more in Ollama itself",
		base: "http://localhost:11434/v1", format: "chat", local: true, list: "/api/tags",
	},
	{
		id: "vllm", name: "vLLM", about: "vLLM on your own computer or network", base: "http://localhost:8000/v1", format: "chat",
		local: true, opens: OPENS,
	},
	{
		id: "litellm", name: "LiteLLM", about: "Your own LiteLLM gateway to many providers", base: "http://localhost:4000/v1",
		format: "chat", local: true,
	},
	{
		id: "custom", name: "Another server", about: "Any server that speaks one of the four formats", base: "", ...OWN, opens: OPENS,
		fields: [field("format", "Format", "What its documentation says it is compatible with",
			{ default: "OpenAI chat", choices: Object.keys(FORMATS) })],
	},
	{
		id: "anthropic", name: "Anthropic", about: "Claude, with your subscription or a key", plan: "claude-plan", base: "https://api.anthropic.com/v1",
		keyPage: "https://platform.claude.com/keys/api-keys", ...CLAUDE, eager: true,
	},
	{
		id: "openai", name: "OpenAI", about: "GPT, with your ChatGPT subscription or a key", plan: "chatgpt-plan", base: "https://api.openai.com/v1",
		keyPage: "https://platform.openai.com/api-keys", ...GPT,
	},
	{
		id: "gemini", name: "Google Gemini", about: "Gemini, from its maker, with a key of Google AI Studio",
		base: "https://generativelanguage.googleapis.com/v1beta", keyPage: "https://aistudio.google.com/api-keys", format: "gemini",
		auth: "x-goog-api-key",
	},
	{
		id: "openrouter", name: "OpenRouter", about: "One key for the models of nearly all providers",
		base: "https://openrouter.ai/api/v1", keyPage: "https://openrouter.ai/settings/keys",
		format: "chat", session: "session_id", think: [[/./, reasoning, { ...LEVELS, max: "max" }]], details: true, skip: /:batch$/,
		forClaude: { cache_control: { type: "ephemeral" } },
	},
	{
		id: "xai", name: "xAI", about: "Grok, from its maker", base: "https://api.grok.com/v1",
		keyPage: "https://console.x.ai/team/default/api-keys", ...GPT,
		think: [[/grok-4\.3/, reasoning, { off: "none", low: "low", medium: "medium" }], [/grok-4\.[67]/, reasoning, TO_XHIGH],
			[/./, reasoning, ALWAYS]],
	},
	{
		id: "deepseek", name: "DeepSeek", about: "The DeepSeek models, from their maker", base: "https://api.deepseek.com",
		keyPage: "https://platform.deepseek.com/api_keys",
		format: "chat", echo: "reasoning_content", think: [[/./, thinking, { off: "", ...TO_MAX }]],
	},
	{
		id: "mistral", name: "Mistral", about: "The Mistral models, from their maker", base: "https://api.mistral.ai/v1",
		keyPage: "https://console.mistral.ai/api-keys",
		format: "chat", session: "prompt_cache_key", countsUnasked: true, mistral: true, files: { side: 10_000 },
		think: [[/mistral-large/, effort, ALWAYS], [/mistral-(medium|small)/, effort, { off: "none", high: "high" }]],
	},
	{
		id: "moonshot", name: "Moonshot", about: "Kimi, from its maker", base: "https://api.moonshot.ai/v1",
		keyPage: "https://platform.kimi.ai/console/api-keys", ...KIMI,
	},
	{
		id: "moonshot-cn", name: "Moonshot (China)", about: "Kimi, for keys made in China", base: "https://api.moonshot.cn/v1",
		keyPage: "https://platform.kimi.com/console/api-keys", ...KIMI,
	},
	{
		id: "zai", name: "Z.ai", about: "The GLM models, from their maker", base: "https://api.z.ai/api/paas/v4",
		keyPage: "https://z.ai/manage-apikey/apikey-list", ...GLM,
	},
	{
		id: "zai-coding", name: "Z.ai Coding Plan", about: "The GLM models, by subscription",
		base: "https://api.z.ai/api/coding/paas/v4", keyPage: "https://z.ai/manage-apikey/apikey-list", ...GLM,
	},
	{
		id: "zhipu", name: "Zhipu (China)", about: "The GLM models, for keys made in China",
		base: "https://open.bigmodel.cn/api/paas/v4", keyPage: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys", ...GLM,
	},
	{
		id: "qwen", name: "QwenCloud", ...QWEN, base: "https://{region}.maas.qwencloudapi.com/compatible-mode/v1",
		keyPage: "https://home.qwencloud.com/api-keys",
		fields: [field("region", "Region", "Where the key was made", {
			default: "ap-southeast-1", choices: ["ap-southeast-1", "us-east-1", "eu-central-1", "ap-northeast-1", "cn-hongkong",
				"cn-beijing"],
		})],
	},
	{
		id: "qwen-intl", name: "Alibaba Model Studio (international)",
		base: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", ...QWEN,
	},
	{ id: "qwen-cn", name: "Alibaba Model Studio (China)", base: "https://dashscope.aliyuncs.com/compatible-mode/v1", ...QWEN },
	{
		id: "minimax", name: "MiniMax", about: "The MiniMax models, from their maker", base: "https://api.minimax.io/anthropic/v1",
		keyPage: "https://platform.minimax.io/user-center/basic-information/interface-key",
		...CLAUDE, auth: undefined, think: [[/m3(?!\.)/, effort, SWITCH], [/./, effort, { ...ALWAYS, max: "max" }]],
	},
	{
		id: "cohere", name: "Cohere", about: "The Command models, from their maker", base: "https://api.cohere.ai/compatibility/v1",
		keyPage: "https://dashboard.cohere.com/api-keys",
		format: "chat", think: [[/./, effort, { off: "none", high: "high" }]],
	},
	{
		id: "stepfun", name: "StepFun", about: "The Step models, from their maker", base: "https://api.stepfun.ai/v1",
		keyPage: "https://platform.stepfun.ai/interface-key",
		format: "chat",
		think: [[/step-3\.5/, effort, { low: "low", high: "high" }], [/step-3/, effort, ALWAYS],
			[/./, effort, { ...ALWAYS, max: "max" }]],
	},
	{
		id: "groq", name: "Groq", about: "Open models, very fast", base: "https://api.groq.com/openai/v1",
		keyPage: "https://console.groq.com/keys", format: "chat", maxOutput: COMPLETION, files: { count: 3 },
	},
	{
		id: "cerebras", name: "Cerebras", about: "Open models, very fast", base: "https://api.cerebras.ai/v1",
		keyPage: "https://cloud.cerebras.ai/",
		format: "chat", maxOutput: COMPLETION, session: "prompt_cache_key", list: "/public/v1/models",
		think: [[/glm|kimi-k3/, effort, TO_MAX], ...EFFORT],
	},
	{
		id: "together", name: "Together AI", about: "Open models", base: "https://api.together.ai/v1",
		keyPage: "https://api.together.ai/settings/projects/~current/api-keys", format: "chat", session: "prompt_cache_key",
		think: [[/gpt-oss/, effort, ALWAYS], [/./, enabled, { ...ALWAYS, off: "" }]],
	},
	{
		id: "fireworks", name: "Fireworks AI", about: "Open models", base: "https://api.fireworks.ai/inference/v1",
		keyPage: "https://app.fireworks.ai/settings/users/api-keys", format: "chat", session: "prompt_cache_key",
		files: { all: 7_500_000, count: 120 },
	},
	{
		id: "huggingface", name: "Hugging Face", about: "Open models from many hosts with one token",
		base: "https://router.huggingface.co/v1",
		keyPage: "https://huggingface.co/settings/tokens/new?ownUserPermissions=inference.serverless.write&tokenType=fineGrained",
			format: "chat",
	},
	{
		id: "deepinfra", name: "DeepInfra", about: "Open models", base: "https://api.deepinfra.com/v1/openai",
		keyPage: "https://deepinfra.com/dash/keys", format: "chat", session: "prompt_cache_key",
	},
	{
		id: "baseten", name: "Baseten", about: "Open models", base: "https://inference.baseten.co/v1",
		keyPage: "https://app.baseten.co/settings/api_keys", format: "chat", sessionHeader: "x-session-affinity",
	},
	{
		id: "nebius", name: "Nebius Token Factory", about: "Open models", base: "https://api.tokenfactory.nebius.com/v1",
		keyPage: "https://tokenfactory.nebius.com/project/api-keys", format: "chat", list: "/v1/models?verbose=true",
	},
	{
		id: "novita", name: "Novita AI", about: "Open models", base: "https://api.novita.ai/openai",
		keyPage: "https://novita.ai/settings/key-management",
		format: "chat", think: [[/./, flag, SWITCH]], extra: { separate_reasoning: true },
	},
	{
		id: "siliconflow", name: "SiliconFlow", about: "Open models", base: "https://api.siliconflow.com/v1",
		keyPage: "https://cloud.siliconflow.com/account/ak", format: "chat", think: [[/./, flag, SWITCH]],
	},
	{
		id: "sambanova", name: "SambaNova", about: "Open models, very fast", base: "https://api.sambanova.ai/v1",
		keyPage: "https://cloud.sambanova.ai/apis", format: "chat",
	},
	{
		id: "nvidia", name: "NVIDIA", about: "Open models, to try and to run", base: "https://integrate.api.nvidia.com/v1",
		keyPage: "https://build.nvidia.com/settings/api-keys", format: "chat",
	},
	{
		id: "scaleway", name: "Scaleway", about: "Open models, in Europe", base: "https://api.scaleway.ai/v1",
		keyPage: "https://console.scaleway.com/iam/api-keys", format: "chat", maxOutput: COMPLETION,
	},
	{
		id: "ollama-cloud", name: "Ollama Cloud", about: "Open models on Ollama's own computers", base: "https://ollama.com/v1",
		keyPage: "https://ollama.com/settings/keys", format: "chat",
	},
	{
		id: "perplexity", name: "Perplexity", about: "The models of several makers",
		base: "https://api.perplexity.ai/orchestrator/v1",
		keyPage: "https://console.perplexity.ai/project/keys", format: "chat",
	},
	{
		id: "venice", name: "Venice", about: "Open models and others", base: "https://api.venice.ai/api/v1",
		keyPage: "https://venice.ai/settings/api",
		format: "chat", session: "prompt_cache_key",
	},
	{
		id: "aihubmix", name: "AIHubMix", about: "One key for the models of many providers", base: "https://aihubmix.com/v1",
		keyPage: "https://console.aihubmix.com/workspaces/default/keys", format: "chat", list: "/api/v1/models", maxOutput: COMPLETION,
		session: "prompt_cache_key", details: true,
	},
	{
		id: "volcengine", name: "Volcengine Ark", about: "Doubao and others, from ByteDance, in China",
		base: "https://ark.cn-beijing.volces.com/api/v3", keyPage: "https://ark.volcengine.com/region:cn-beijing/apikey", ...ARK,
	},
	{
		id: "byteplus", name: "BytePlus ModelArk", about: "ByteDance's models outside China",
		base: "https://ark.ap-southeast.bytepluses.com/api/v3",
		keyPage: "https://console.byteplus.com/ark/region:ark+ap-southeast-1/apiKey", ...ARK,
	},
	{
		id: "azure", name: "Microsoft Azure", about: "GPT and others in your own Azure. A model's name is that of your deployment",
		base: "https://{resource}.openai.azure.com/openai/v1", keyPage: "https://ai.azure.com", ...GPT, auth: "api-key",
		fields: [field("resource", "Resource", "The first part of its address: made-up in https://made-up.openai.azure.com")],
	},
	{
		id: "bedrock", name: "Amazon Bedrock, Claude", about: "Claude in your own AWS, with a key of Bedrock or an access key",
		base: "https://bedrock-runtime.{region}.amazonaws.com", keyPage: "https://console.aws.amazon.com/bedrock/home#/api-keys",
		format: "bedrock", claudePicture: 3_750_000, auth: "aws", keyless: true, accept: "application/vnd.amazon.eventstream",
			eager: true,
		fields: [
			AWS_REGION,
			field("accessKey", "Access key ID", "Only without a key of Bedrock: an access key of AWS", { required: false }),
			field("secretKey", "Secret access key", "The secret of that access key", { required: false, secret: true }),
			field("token", "Session token", "Only for an access key that is good for some hours", { required: false, secret: true }),
		],
	},
	{
		id: "bedrock-open", name: "Amazon Bedrock, open models",
		about: "Qwen, DeepSeek, Kimi and others in your own AWS, with a key of Bedrock",
		base: "https://bedrock-mantle.{region}.api.aws/v1", keyPage: "https://console.aws.amazon.com/bedrock/home#/api-keys",
		format: "chat", maxOutput: COMPLETION, fields: [AWS_REGION], skip: /anthropic\.|openai\.gpt-[5-9]|gemma/,
	},
	{
		id: "vertex", name: "Google Cloud", about: "Gemini and Claude in your own Google Cloud (Vertex AI)",
		keyPage: "https://console.cloud.google.com/iam-admin/serviceaccounts",
		base: "https://{region}-aiplatform.googleapis.com/v1/projects/{project}/locations/{region}",
		mend: (address) => address.replace("//global-aiplatform", "//aiplatform")
			.replace(/\/\/(us|eu)-aiplatform/, "//aiplatform.$1.rep"),
		format: "vertex", claudePicture: 3_750_000, auth: "google", eager: true, keyLabel: "Service account",
		keyHelp: "The whole JSON file of a service account's key",
		fields: [
			field("project", "Project", "The ID of your Google Cloud project, such as made-up-123456"),
			field("region", "Region", "global, or us or eu to stay there", { default: "global" }),
		],
	},
	{
		id: "vercel", name: "Vercel AI Gateway", about: "One key for the models of many providers",
		base: "https://ai-gateway.vercel.sh/v1", keyPage: "https://vercel.com/docs/ai-gateway/authentication-and-byok/api-keys",
		format: "chat", details: true,
		think: [[/./, reasoning, LEVELS]], session: "session_id", extra: { providerOptions: { gateway: { caching: "auto" } } }
	},
	// The last two stand behind the button of Anthropic and OpenAI, which has the first word of their name.
	{
		id: "claude-plan", name: "Claude, with your subscription", base: "", format: "program",
		about: "Needs Claude Code on this computer, with you signed in there",
		fields: [field(BEYOND, "Beyond the plan", "What to do when Claude bills extra usage beside your plan",
			{ default: "Stop", choices: ["Stop", GO_ON] })],
	},
	{
		id: "chatgpt-plan", name: "ChatGPT, with your subscription", base: "", format: "program", think: GPT.think,
		about: "Needs OpenAI's Codex on this computer, with you signed in there",
		fields: [field(BEYOND, "Beyond the plan", "What to do when ChatGPT takes credits beside your plan",
			{ default: "Stop", choices: ["Stop", GO_ON] })],
	},
];

const BY_ID = new Map(TABLE.map((line) => [line.id, line]));

/** Undefined for one that is no longer in the table. */
export function lineOf({ known, values }: Provider): Line | undefined {
	const line = BY_ID.get(known);
	return line?.id === "custom" ? { ...line, ...FORMATS[values.format] } : line;
}

const NEAR = "Of the server, such as http://localhost:8080/v1";
const BETWEEN = "Another one only for a gateway in between";

export const known: KnownProvider[] = TABLE.map((line) => {
	const { id, name, about, base, local = false, keyPage = "", plan, keyLabel, keyHelp, keyless, fields = [] } = line;
	return {
		id, name, about, local, keyPage, plan,
		fields: line.format === "program" ? fields : [
			// One whose address is made of the user's fields has no other.
			...(base.includes("{") ? [] : [field("url", "Address", local ? NEAR : BETWEEN, { default: base })]),
			...fields,
			field(KEY, keyLabel ?? "Key", keyHelp ?? (local ? "Only if the server asks for one" : ""),
				{ required: !local && !keyless, secret: true }),
		],
	};
});

const ruleOf = (line: Line, model: string): [Way, Words] => {
	const name = model.toLowerCase();
	const fits = ([one]: readonly [RegExp, ...unknown[]]) => one.test(name);
	const own = line.think?.find(fits);
	if (own || line.think) return own ? [own[1], own[2]] : [effort, {}];
	const same = (levels: Thinking[], max: string): Words =>
		Object.fromEntries(levels.map((level) => [level, { off: "none", max }[level as string] ?? level]));
	const words = claudeOf(name) ? same(claudeLevels(name), "max")
		: /gemini-/.test(name) ? same(geminiLevels(name.replace(/.*(?=gemini-)/, "")), "xhigh")
		: MAKERS.find(fits)?.[1] ?? (/gpt-|(^|\/)o\d/.test(name) ? GPT.think.find(fits)![2] : LEVELS);
	return [effort, words];
};

/** The fields that ask for this much thinking, in the server's words for this model. */
export function thinkingFor(line: Line, { id, words: told }: Pick<ModelInfo, "id" | "words">, level: Thinking): Json {
	const [way, words] = ruleOf(line, id);
	return level === "default" ? {} : way(level !== "off", told?.[level] ?? words[level] ?? "");
}

const ORDER: Thinking[] = ["off", "low", "medium", "high", "max"];
/** What servers call a level, the best word first. */
const CALLED: Partial<Record<Thinking, string[]>> = { off: ["none", "off"], low: ["low", "minimal"], max: ["max", "xhigh"] };

/** The levels of a model: those that its server names in `told`, or else, when it says nothing, those that its maker does. */
export function levelsOf(line: Line, model: string, told: string[] = []): Pick<ModelInfo, "thinking" | "words"> {
	const { format } = line;
	const claude = claudeOf(model) !== null && /messages|bedrock|vertex/.test(format);
	const own = claude || (format === "messages" && !line.think) ? claudeLevels(model)
		: format === "gemini" || format === "vertex" ? geminiLevels(model) : null;
	if (own) {
		const isTold = (level: Thinking) => told.includes(level) || (level === "off" && told.includes("none"));
		return { thinking: own.filter((level) => !told.length || isTold(level)) };
	}
	const words = ruleOf(line, model)[1];
	if (!told.length) return { thinking: ORDER.filter((level) => level in words) };
	const theirs: Words = {};
	const thinking = ORDER.filter((level) => {
		const word = [words[level], ...(CALLED[level] ?? [level])].find((one) => one && told.includes(one));
		// Where thinking is only turned on, the word is ours, and "off" is a switch at some.
		if (!word) return level === "high" && told.includes("on");
		if (word !== words[level] && !(level === "off" && level in words)) theirs[level] = word;
		return true;
	});
	return { thinking, ...(Object.keys(theirs).length ? { words: theirs } : {}) };
}

/** The most a model can do that is no more than what is asked for, or else the least it can. Only who asks for "off" gets it. */
export function nearest(level: Thinking, levels: Thinking[]): Thinking {
	if (level === "default" || !levels.length || levels.includes(level)) return levels.length ? level : "default";
	const thinks = ORDER.filter((one) => one !== "off" && levels.includes(one));
	return thinks.findLast((one) => ORDER.indexOf(one) < ORDER.indexOf(level)) ?? thinks[0] ?? "default";
}
