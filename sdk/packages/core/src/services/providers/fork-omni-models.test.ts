/** Fork: an Omni Server's model list, asked from a made-up server on this computer. */
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { MODEL_COLLECTIONS_BY_PROVIDER_ID } from "@cline/llms";
import { afterEach, describe, expect, it } from "vitest";
import { usesOpenAICompatibleClient } from "../llms/handler-factory";
import {
	clearPublicModelsCatalogCache,
	isPrivateModelCatalogProvider,
	resolveProviderConfig,
} from "../llms/provider-defaults";
import {
	connectionBaseUrl,
	parseOmniModels,
	readOmniModels,
} from "./fork-omni-models";
import { fetchModelIdsFromSource } from "./model-source";

const LIST = {
	object: "list",
	data: [
		{
			id: "gate/chat-big",
			object: "model",
			meta: { n_ctx: 65_536, n_ctx_train: 262_144 },
			architecture: {
				input_modalities: ["text", "image", "file"],
				output_modalities: ["text"],
			},
		},
		{ id: "gate/pictures", media: { endpoint: "/v1/images/generations" } },
		{ id: "gate/speech", media: { endpoint: "audio/speech" } },
		{
			id: "gate/listener",
			context_length: 32_000,
			max_output_tokens: 4_000,
			media: null,
			media_limits: { vision: {}, audio: { max_content_size_bytes: 1 } },
		},
		{ id: "drawer", architecture: { output_modalities: ["image"] } },
		{ id: "plain", meta: { n_ctx_train: 8_192 } },
		{ object: "model" },
	],
};

const servers: http.Server[] = [];

async function serve(answer: {
	status?: number;
	body?: unknown;
	key?: string;
}): Promise<{ url: string; asked: http.IncomingMessage[] }> {
	const asked: http.IncomingMessage[] = [];
	const server = http.createServer((request, response) => {
		asked.push(request);
		const refused =
			answer.key && request.headers.authorization !== `Bearer ${answer.key}`;
		const found = request.url === "/v1/models";
		response
			.writeHead(refused ? 401 : found ? (answer.status ?? 200) : 404)
			.end(
				typeof answer.body === "string"
					? answer.body
					: JSON.stringify(answer.body ?? LIST),
			);
	});
	servers.push(server);
	await new Promise<void>((resolve) =>
		server.listen(0, "127.0.0.1", () => resolve()),
	);
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		asked,
	};
}

afterEach(async () => {
	clearPublicModelsCatalogCache();
	await Promise.all(
		servers
			.splice(0)
			.map((server) => new Promise((resolve) => server.close(resolve))),
	);
});

describe("parseOmniModels", () => {
	it("keeps the chat models, by their ids as listed, with what the list says of each", () => {
		expect(parseOmniModels(LIST)).toEqual({
			"gate/chat-big": {
				id: "gate/chat-big",
				name: "gate/chat-big",
				contextWindow: 65_536,
				modalities: { input: ["text", "image"], output: ["text"] },
			},
			"gate/listener": {
				id: "gate/listener",
				name: "gate/listener",
				contextWindow: 32_000,
				maxTokens: 4_000,
				modalities: { input: ["text", "image", "audio"], output: ["text"] },
			},
			// What it was trained for isn't what the server took it in with.
			plain: { id: "plain", name: "plain" },
		});
	});

	it("takes a list without any media fields as chat models", () => {
		expect(Object.keys(parseOmniModels({ data: [{ id: "a" }, "b"] }))).toEqual([
			"a",
			"b",
		]);
		expect(parseOmniModels({ error: "no" })).toEqual({});
	});
});

describe("readOmniModels", () => {
	it("sends the key and the headers, and adds /v1 to an address without a path", async () => {
		const server = await serve({ key: "made-up-key" });
		const models = await readOmniModels({
			baseUrl: `${server.url}/`,
			apiKey: "made-up-key",
			headers: { "X-Made-Up": "yes" },
		});
		expect(Object.keys(models)).toHaveLength(3);
		expect(server.asked[0]?.headers["x-made-up"]).toBe("yes");
	});

	it("adds /v1 only to an Omni Server's address without a path", () => {
		const of = (baseUrl?: string) => connectionBaseUrl("omni", baseUrl);
		expect(of("http://one:1")).toBe("http://one:1/v1");
		expect(of(" http://one:1/ ")).toBe("http://one:1/v1");
		expect(of("http://one:1/api/")).toBe("http://one:1/api/");
		expect(of("not an address")).toBe("not an address");
		expect(of(undefined)).toBeUndefined();
		expect(connectionBaseUrl("openai-compatible", "http://one:1")).toBe(
			"http://one:1",
		);
	});

	it("says plainly what is wrong, and never shows the key", async () => {
		const locked = await serve({ key: "made-up-key" });
		await expect(readOmniModels({ baseUrl: locked.url })).rejects.toThrow(
			/asks for an API key \(HTTP 401\)/,
		);
		const wrong = readOmniModels({ baseUrl: locked.url, apiKey: "wrong-key" });
		await expect(wrong).rejects.toThrow(/refused the API key \(HTTP 401\)/);
		await expect(wrong).rejects.not.toThrow(/wrong-key/);

		const server = await serve({});
		await expect(
			readOmniModels({ baseUrl: `${server.url}/elsewhere` }),
		).rejects.toThrow(/end in \/v1/);
		const page = await serve({ body: "<html></html>" });
		await expect(readOmniModels({ baseUrl: page.url })).rejects.toThrow(
			/isn't a model list/,
		);
		const broken = await serve({ status: 500 });
		await expect(readOmniModels({ baseUrl: broken.url })).rejects.toThrow(
			/HTTP 500/,
		);
		await expect(readOmniModels({})).rejects.toThrow(/isn't set/);
		await expect(readOmniModels({ baseUrl: "localhost:1" })).rejects.toThrow(
			/isn't a web address/,
		);
	});

	it("says that a server that is off doesn't answer", async () => {
		const server = await serve({});
		const closing = servers.pop();
		await new Promise((resolve) => closing?.close(resolve));
		await expect(readOmniModels({ baseUrl: server.url })).rejects.toThrow(
			/No answer from .* Is the server running/,
		);
	});
});

describe("the omni provider", () => {
	it("is a provider of its own that speaks what OpenAI Compatible speaks", () => {
		const { provider, models } = MODEL_COLLECTIONS_BY_PROVIDER_ID.omni;
		expect(provider.name).toBe("Omni Server");
		expect(provider.client).toBe(
			MODEL_COLLECTIONS_BY_PROVIDER_ID["openai-compatible"].provider.client,
		);
		expect(models).toEqual({});
		expect(isPrivateModelCatalogProvider("omni")).toBe(true);
		// The server's media limits are read for it as they are for OpenAI Compatible.
		expect(
			usesOpenAICompatibleClient({ providerId: "omni", modelId: "a" }),
		).toBe(true);
	});

	it("gives the chat models to the picker, and the reason when there are none", async () => {
		const server = await serve({});
		const baseUrl = `${server.url}/v1`;
		const config = { providerId: "omni", modelId: "", baseUrl };
		const resolved = await resolveProviderConfig("omni", undefined, config);
		expect(Object.keys(resolved?.knownModels ?? {}).sort()).toEqual([
			"gate/chat-big",
			"gate/listener",
			"plain",
		]);
		expect(resolved?.knownModels?.["gate/chat-big"]?.contextWindow).toBe(
			65_536,
		);
		// The CLI's refresh reads the ids alone.
		expect(
			await fetchModelIdsFromSource(`${baseUrl}/models`, "omni", { baseUrl }),
		).toEqual(["gate/chat-big", "gate/listener", "plain"]);

		const locked = await serve({ key: "made-up-key" });
		await expect(
			resolveProviderConfig(
				"omni",
				{ failOnError: true },
				{ ...config, baseUrl: locked.url },
			),
		).rejects.toThrow(/asks for an API key/);
	});
});
