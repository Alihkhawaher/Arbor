/** Why a request failed: from the network's error, or from what the server said, to a `FailKind` and plain words. */

import { type FailKind, ModelError } from "../api";
import type { NetError } from "../net";
import { all, isObject, type Json, num, parse, str } from "./common";

const LONGEST = 600; // So much of a server's words is shown.

const TOO_LONG = new RegExp([
	"context[ _](size|length|window|limit)", // llama.cpp; OpenAI, vLLM, Mistral and most like them; OpenRouter; Anthropic
	"input tokens exceed", "prompt( is)? too long", "input token count", "input is too long", // OpenAI, Anthropic, Gemini, Bedrock
	"maximum prompt length", "too many tokens", // xAI, Cohere
].join("|"));
const CREDIT = new RegExp([
	"insufficient[ _](quota|balance|credit|funds)", "billing_error", "enforced_spend_limit", "credit balance", "out of credit",
	"specified (workspace )?api usage limits",
].join("|"));
const KEY = new RegExp("api[ _]key not valid|(invalid|incorrect|wrong)[ _]api[ _]key|authentication_error|permission_error"
	+ "|accessdenied|unrecognizedclient");
/** Too much for now, though the words are of length: Groq says 413 to it, and Bedrock "too many tokens, please wait". */
const THIS_MINUTE = /rate_limit_exceeded|per minute|throttl/;
/** "Limit 30000, Requested 51244": this request alone is more than the account may send in a minute, so it never passes. */
const SIZES = /\blimit:? ~?([\d,]+).*?\brequested:? ~?([\d,]+)/s;
const isTooMuch = (text: string) => {
	const [limit, asked] = (SIZES.exec(text)?.slice(1) ?? []).map((size) => Number(size.replaceAll(",", "")));
	return /request too large for/.test(text) || asked > limit;
};
const REFUSED = /invalid_request|not_found|invalid_prompt|validationexception|invalid_argument/;

/**
 * It is there and still loads its model: llama.cpp's "Loading model", LocalAI's `model_loading`, "Model x is currently loading".
 * Only with 503, and not when the loading failed: it is asked again until it says something else.
 */
const LOADS = /\bloading model\b|model_loading|\bis (currently |still )?loading\b/;
const LOADED_NOT = /fail|error loading/;

function kindOf(status: number, text: string): FailKind {
	const long = TOO_LONG.test(text) && !THIS_MINUTE.test(text);
	if ((status === 413 || status === 429) && isTooMuch(text)) return "refused";
	if (/context_length_exceeded|exceed_context_size/.test(text)) return "tooLong";
	if (status === 402 || (CREDIT.test(text) && (status < 500 || !status))) return "credit";
	if (status === 401 || status === 403) return "key";
	if (long && (!status || [400, 413, 422].includes(status) || status >= 500)) return "tooLong"; // Some gateways say it with 500.
	// Without a word of tokens it counts bytes: a proxy's page says so, and Anthropic's `request_too_large`.
	if (status === 413 && !THIS_MINUTE.test(text)) return /token|context/.test(text) ? "tooLong" : "refused";
	if (KEY.test(text) && (!status || status === 400)) return "key"; // Several answer a wrong key with 400.
	if ([408, 409, 413, 424, 425, 429].includes(status)) return "busy";
	if (status === 501 || status === 505) return "refused";
	if (status >= 500) return text.includes("not supported") ? "refused" : "busy"; // llama.cpp says so of a picture.
	if (status >= 400) return "refused";
	return REFUSED.test(text) ? "refused" : "busy";
}

const THIS_SIZE = "request of this size";
/** A refusal that names a picture, a PDF, a sound or a video, or the size of all. */
export const OF_A_FILE = new RegExp(`image|picture|photo|audio|video|\\bpdf|\\bmedia|\\bdocument\\b|${THIS_SIZE}`, "i");
export const OF_SIZE = new RegExp(THIS_SIZE);

/** A refusal of how much the model shall think, and not of a thought that it gave before. */
export const OF_A_LEVEL = /^(?!.*(signature|encrypted|summar)).*(reasoning[ _.]?(effort|level|strength)|\beffort\b|thinking[ _.]?(level|budget|config|type|mode)|enable_thinking|thinking.*not support|not support.*(thinking|reasoning))/is;

/** `body`: what came with a status, or an error in the middle of a stream, with status 0. */
export function refusal(name: string, keyed: boolean, status: number, headers: Record<string, string>, body: Json): ModelError {
	const whole = typeof body === "string" ? parse(body) : body;
	const value = Array.isArray(whole) ? whole[0] : whole; // Google wraps the one error in a list.
	const error = value?.error ?? value;
	let said = wordsOf(typeof error === "string" ? value : error) || wordsOf(value);
	// A gateway's own words often say only that the provider behind it failed.
	const raw = error?.metadata?.raw;
	if (raw) said += `: ${wordsOf(typeof raw === "string" ? (parse(raw)?.error ?? parse(raw)) : raw) || str(raw)}`;
	if (!said && value === undefined && typeof body === "string" && !body.trimStart().startsWith("<")) said = body.trim();

	const codes = [error?.code, error?.type, error?.status, error?.error_code, value?.code, value?.type, error?.details?.error_code]
		.filter((code) => typeof code === "string" || typeof code === "number").map(String);
	// Inside a stream the error's own number is the status.
	if (!status) status = codes.map(Number).find((code) => code >= 400 && code < 600) ?? 0;
	const text = [...codes, said].join(" ").toLowerCase();
	const kind = kindOf(status, text);
	const loads = kind === "busy" && status === 503 && LOADS.test(text) && !LOADED_NOT.test(said.toLowerCase());

	const what = kind === "key" ? (status === 403 ? "doesn't allow this" : keyed ? "doesn't accept the key" : "wants a key")
		: kind === "credit" ? "says that the account is out of credit"
		: kind === "tooLong" ? "says that the conversation is too long for this model"
		: kind === "busy" ? (status === 429 ? "wants fewer requests" : "can't answer right now")
		: status === 413 && !isTooMuch(text) ? `or a server in between, such as a proxy, refuses a ${THIS_SIZE}`
		: status === 413 || status === 429 ? "takes no request as large as this one from your account"
		: "refused the request";
	if (said.length > LONGEST) said = `${said.slice(0, LONGEST)}…`;
	const message = `${name} ${what}${status ? ` (${status})` : ""}${said ? `: ${said}` : "."}`;
	return new ModelError(kind, message, waitOf(headers, error), false, loads);
}

/** Where its words for people are: `message` mostly, `error_description` at Google's sign-in, `detail` and `msg` at Mistral. */
function wordsOf(value: Json): string {
	if (typeof value === "string") return value.trim();
	if (Array.isArray(value)) return value.map(wordsOf).find(Boolean) ?? "";
	if (!isObject(value)) return "";
	return ["message", "Message", "error_description", "error", "detail", "msg", "errors"].map((name) => wordsOf(value[name]))
		.find(Boolean) ?? "";
}

function waitOf(headers: Record<string, string>, error: Json): number {
	const after = headers["retry-after"] ?? "";
	const delay = all(error?.details).map((detail) => str(detail?.retryDelay)).find(Boolean); // Google's: "34s".
	const ms = num(Number(headers["retry-after-ms"])) || num(Number(after) * 1000) || num(Date.parse(after) - Date.now());
	return Math.round(ms || num(Number.parseFloat(delay ?? "") * 1000));
}

export function fromNet(error: NetError): ModelError {
	const kind = { stopped: "stopped", unreached: "lost", broken: "lost", refused: "refused", address: "refused" } as const;
	return new ModelError(kind[error.kind], error.message);
}
