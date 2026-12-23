// Fork: a session on an Omni Server chats and calls tools, checked by the requests a made-up server gets.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type AgentConfig, createTool } from "@cline/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveConnectionProviderConfig } from "../../services/llms/handler-factory";
import { toProviderConfig } from "../../services/llms/provider-settings";
import { readOmniModels } from "../../services/providers/fork-omni-models";
import { SessionRuntime } from "./session-runtime-orchestrator";

const MODEL = "gate/made-up-chat";

describe("a session on an Omni Server", () => {
	let server: Server;
	let baseUrl: string;
	let requests: { path?: string; auth?: string; body: string }[];

	beforeEach(async () => {
		requests = [];
		server = createServer((request, response) => {
			const chunks: Buffer[] = [];
			request.on("data", (chunk) => chunks.push(chunk));
			request.on("end", () => {
				const body = Buffer.concat(chunks).toString("utf8");
				requests.push({
					path: request.url,
					auth: request.headers.authorization,
					body,
				});
				if (request.url !== "/v1/chat/completions") {
					response
						.writeHead(200, { "Content-Type": "application/json" })
						.end(JSON.stringify({ data: [{ id: MODEL }] }));
					return;
				}
				const chunk = (choice: object) =>
					`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: MODEL, choices: [{ index: 0, ...choice }] })}\n\n`;
				const answer = body.includes('"role":"tool"')
					? [
							{ delta: { role: "assistant", content: "It is blue." } },
							{ delta: {}, finish_reason: "stop" },
						]
					: [
							{
								delta: {
									role: "assistant",
									tool_calls: [
										{
											index: 0,
											id: "call_1",
											type: "function",
											function: {
												name: "made_up_colour",
												arguments: '{"of":"hat"}',
											},
										},
									],
								},
							},
							{ delta: {}, finish_reason: "tool_calls" },
						];
				response
					.writeHead(200, { "Content-Type": "text/event-stream" })
					.end(`${answer.map(chunk).join("")}data: [DONE]\n\n`);
			});
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
	});

	afterEach(async () => {
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	});

	const run = async (config: Partial<AgentConfig>) => {
		const asked: unknown[] = [];
		const session = new SessionRuntime({
			providerId: "omni",
			modelId: MODEL,
			baseUrl,
			systemPrompt: "You name colours.",
			tools: [
				createTool<{ of: string }, string>({
					name: "made_up_colour",
					description: "The colour of a thing.",
					inputSchema: {
						type: "object",
						properties: { of: { type: "string" } },
						required: ["of"],
					},
					execute: async (input) => {
						asked.push(input);
						return "blue";
					},
				}),
			],
			...config,
		} as unknown as AgentConfig);
		try {
			return { result: await session.run("Which colour is the hat?"), asked };
		} finally {
			await session.shutdown();
		}
	};
	const chats = () => requests.filter((r) => r.path === "/v1/chat/completions");

	it("chats and calls tools with its key, by the model's id as listed", async () => {
		const { result, asked } = await run({ apiKey: "made-up-key" });
		expect(asked).toEqual([{ of: "hat" }]);
		expect(result.text).toBe("It is blue.");
		expect(chats()).toHaveLength(2);
		for (const chat of chats()) {
			expect(chat.auth).toBe("Bearer made-up-key");
			expect(JSON.parse(chat.body).model).toBe(MODEL);
		}
	});

	it("works without a key", async () => {
		const { result } = await run({ apiKey: "" });
		expect(result.text).toBe("It is blue.");
		expect(chats()[0]?.auth ?? "").not.toMatch(/Bearer \S/);
	});

	for (const end of ["", "/"]) {
		it(`takes an address without /v1${end ? ", with a slash at its end" : ""}, for the list and the chat`, async () => {
			const typed = `${new URL(baseUrl).origin}${end}`;
			expect(Object.keys(await readOmniModels({ baseUrl: typed }))).toEqual([
				MODEL,
			]);
			// As the CLI's session has it: from the saved settings alone.
			const saved = toProviderConfig({
				provider: "omni",
				model: MODEL,
				baseUrl: typed,
			});
			const fromSettings = await run({
				baseUrl: undefined,
				providerConfig: saved as never,
			});
			expect(fromSettings.result.text).toBe("It is blue.");
			const given = await run({ baseUrl: typed });
			expect(given.result.text).toBe("It is blue.");
			expect(new Set(requests.map((r) => r.path))).toEqual(
				new Set(["/v1/models", "/v1/chat/completions"]),
			);
		});
	}

	it("leaves an address with a path, and another provider's, as they are", () => {
		const addressOf = (providerId: string, baseUrl: string) =>
			resolveConnectionProviderConfig({ providerId, modelId: MODEL, baseUrl })
				.baseUrl;
		for (const own of [
			"http://one:1/v1",
			"http://one:1/api/",
			"http://one:1/a/b",
		]) {
			expect(addressOf("omni", own)).toBe(own);
		}
		expect(addressOf("openai-compatible", "http://one:1")).toBe("http://one:1");
	});
});
