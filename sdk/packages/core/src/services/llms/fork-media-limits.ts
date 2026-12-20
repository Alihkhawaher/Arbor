/**
 * Fork: reads what the model's server says it takes (`media_limits`) from its model list, `GET <baseUrl>/models`.
 *
 * The limits belong to the model loaded now, so they are read again when a turn starts. Only for servers with an
 * OpenAI-style API at an address of the user's own; a server that says nothing costs nothing but the question.
 */

import {
	type AgentConfig,
	type ModelMediaLimits,
	parseMediaLimits,
} from "@cline/shared";
import {
	resolveConnectionProviderConfig,
	usesOpenAICompatibleClient,
} from "./handler-factory";

/** Turns that start together (a session and its subagents) ask once. */
const FRESH_MS = 15_000;
/** A slow list doesn't hold a turn up for longer; its answer is used from the next turn. */
const WAIT_MS = 3_000;
const GIVE_UP_MS = 30_000;

type LimitsByModel = Map<string, ModelMediaLimits>;

interface ServerLimits {
	askedAt: number;
	asking?: Promise<void>;
	/** The last answer; kept when the server doesn't answer. */
	byModel?: LimitsByModel;
}

const servers = new Map<string, ServerLimits>();

function readList(list: unknown): LimitsByModel {
	const byModel: LimitsByModel = new Map();
	const data = (list as { data?: unknown } | null)?.data;
	for (const entry of Array.isArray(data) ? data : []) {
		const id = (entry as { id?: unknown } | null)?.id;
		const limits = parseMediaLimits(
			(entry as { media_limits?: unknown } | null)?.media_limits,
		);
		if (typeof id === "string" && limits) {
			byModel.set(id, limits);
		}
	}
	return byModel;
}

export async function readModelMediaLimits(
	config: AgentConfig,
	options: { waitMs?: number; freshMs?: number } = {},
): Promise<ModelMediaLimits | undefined> {
	const connection = resolveConnectionProviderConfig(config);
	const baseUrl = connection.baseUrl?.trim().replace(/\/+$/, "");
	if (
		!baseUrl ||
		!URL.canParse(baseUrl) ||
		!usesOpenAICompatibleClient(connection)
	) {
		return undefined;
	}

	let server = servers.get(baseUrl);
	if (!server) {
		server = { askedAt: Number.NEGATIVE_INFINITY };
		servers.set(baseUrl, server);
	}
	const known = server;
	if (
		!known.asking &&
		Date.now() - known.askedAt >= (options.freshMs ?? FRESH_MS)
	) {
		known.askedAt = Date.now();
		const ask = async (): Promise<void> => {
			try {
				const response = await (connection.fetch ?? globalThis.fetch)(
					`${baseUrl}/models`,
					{
						headers: {
							...(connection.apiKey
								? { Authorization: `Bearer ${connection.apiKey}` }
								: {}),
							...(connection.headers ?? {}),
						},
						signal: AbortSignal.timeout(GIVE_UP_MS),
					},
				);
				if (response.ok) {
					known.byModel = readList(await response.json());
				}
			} catch {
				// No answer, or not a list: the last answer stays, or the defaults.
			} finally {
				known.asking = undefined;
			}
		};
		known.asking = ask();
	}
	if (known.asking) {
		let timer: ReturnType<typeof setTimeout> | undefined;
		await Promise.race([
			known.asking,
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, options.waitMs ?? WAIT_MS);
			}),
		]);
		clearTimeout(timer);
	}
	return known.byModel?.get(config.modelId);
}
