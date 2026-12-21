// Fork: a session follows the media limits its model's server reports, checked by the requests a made-up server gets.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AgentConfig,
	AgentToolContext,
	MessageWithMetadata,
} from "@cline/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFileReadExecutor } from "../../extensions/tools/executors/file-read";
import { readModelMediaLimits } from "../../services/llms/fork-media-limits";
import { SessionRuntime } from "./session-runtime-orchestrator";

const MB = 1024 * 1024;
const VIDEO = {
	video: { max_content_size_bytes: { value: 3 * MB, unit: "byte" } },
	audio: { max_content_size_bytes: { value: 3 * MB, unit: "byte" } },
};
const picture = (letter: string, bytes: number) => ({
	type: "image" as const,
	data: letter.repeat(bytes),
	mediaType: "image/png",
});

describe("media limits reported by the model's server", () => {
	let server: Server;
	let baseUrl: string;
	let limits: unknown;
	let refuse: boolean;
	let listDelayMs: number;
	let lists: number;
	let bodies: string[];

	beforeEach(async () => {
		limits = undefined;
		refuse = false;
		listDelayMs = 0;
		lists = 0;
		bodies = [];
		server = createServer((request, response) => {
			const chunks: Buffer[] = [];
			request.on("data", (chunk) => chunks.push(chunk));
			request.on("end", () => {
				if (request.url === "/v1/models") {
					lists++;
					const entry = { id: "made-up", media_limits: limits };
					setTimeout(
						() =>
							response
								.writeHead(200, { "Content-Type": "application/json" })
								.end(JSON.stringify({ data: [entry, { id: "other" }, null] })),
						listDelayMs,
					);
					return;
				}
				bodies.push(Buffer.concat(chunks).toString("latin1"));
				if (refuse) {
					response.writeHead(413, { "Content-Type": "application/json" }).end(
						JSON.stringify({
							error: {
								message: "This made-up server takes at most 4 MB.",
								type: "payload_too_large",
								max_request_bytes: 4 * MB,
							},
						}),
					);
					return;
				}
				const chunk = (choice: object) =>
					`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: "made-up", choices: [{ index: 0, ...choice }] })}\n\n`;
				response
					.writeHead(200, { "Content-Type": "text/event-stream" })
					.end(
						`${chunk({ delta: { role: "assistant", content: "Seen." } })}${chunk({ delta: {}, finish_reason: "stop" })}data: [DONE]\n\n`,
					);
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

	const configFor = (
		initialMessages: MessageWithMetadata[] = [],
	): AgentConfig =>
		({
			providerId: "openai-compatible",
			modelId: "made-up",
			apiKey: "made-up-key",
			baseUrl,
			systemPrompt: "You look at things.",
			tools: [],
			knownModels: {
				"made-up": {
					id: "made-up",
					name: "made-up",
					capabilities: ["images", "tools", "streaming"],
					contextWindow: 100_000,
				},
			},
			initialMessages,
		}) as unknown as AgentConfig;

	const readBy = (
		...content: ReturnType<typeof picture>[]
	): MessageWithMetadata[] => [
		{ role: "user", content: "Read them." },
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id: "t1",
					name: "read_media",
					input: { path: "x" },
				},
			],
		},
		{
			role: "user",
			content: [
				{ type: "tool_result", tool_use_id: "t1", name: "read_media", content },
			],
		},
	];

	const ask = async (messages: MessageWithMetadata[]) => {
		const session = new SessionRuntime(configFor(messages));
		try {
			return await session.continue("What do you see?");
		} finally {
			await session.shutdown();
		}
	};
	/** Which made-up pictures, each of one letter, arrived. */
	const arrived = () =>
		[
			...(bodies.at(-1) ?? "").matchAll(
				/data:([a-z0-9/]+);base64,([A-Z])\2{99}/g,
			),
		].map((match) => `${match[1]} ${match[2]}`);

	it("sends a picture larger than the default when the server takes it", async () => {
		const large = readBy(picture("A", 8 * MB));
		await ask(large);
		expect(arrived()).toEqual([]);
		expect(bodies[0]).toContain("media omitted");

		limits = {
			max_request_bytes: 64 * MB,
			vision: { max_prompt_image_size: 48 * MB },
		};
		// The list is asked again at the next turn, once the last answer isn't fresh any more.
		await readModelMediaLimits(configFor(), { freshMs: 0 });
		await ask(large);
		expect(arrived()).toEqual(["image/png A"]);
	});

	it("keeps a request under the smaller of the two sizes, with the newest pictures", async () => {
		limits = {
			max_request_bytes: 64 * MB,
			gateway_max_request_bytes: 4 * MB,
		};
		await ask(readBy(picture("A", MB), picture("B", MB), picture("C", 2 * MB)));
		expect(arrived()).toEqual(["image/png C"]);
		expect(bodies[0].length).toBeLessThan(4 * MB);
	});

	it("sends a video and sound to a model that takes them, and to no other", async () => {
		const messages = readBy(
			{ ...picture("V", 4000), mediaType: "video/mp4" },
			{ ...picture("S", 4000), mediaType: "audio/mpeg" },
		);
		await ask(messages);
		expect(bodies[0]).not.toContain("VVVV");
		expect(bodies[0]).not.toContain("SSSS");
		expect(bodies[0]).toContain("media omitted");

		limits = VIDEO;
		await readModelMediaLimits(configFor(), { freshMs: 0 });
		await ask(messages);
		const parts = (
			JSON.parse(bodies[1]).messages as { role: string; content: unknown }[]
		).flatMap((message) =>
			message.role === "user" && Array.isArray(message.content)
				? message.content
				: [],
		);
		expect(parts).toContainEqual({
			type: "video_url",
			video_url: { url: `data:video/mp4;base64,${"V".repeat(4000)}` },
		});
		expect(parts).toContainEqual({
			type: "input_audio",
			input_audio: { data: "S".repeat(4000), format: "mp3" },
		});
		expect(bodies[1]).toContain("see following user message for video");
	});

	it("sends a picture the user attaches as image_url", async () => {
		const session = new SessionRuntime(configFor());
		try {
			await session.continue("What is this?", [
				`data:image/png;base64,${"P".repeat(100)}`,
			]);
		} finally {
			await session.shutdown();
		}
		const user = (
			JSON.parse(bodies[0]).messages as { role: string; content: unknown }[]
		).find((message) => message.role === "user");
		expect(user?.content).toContainEqual({
			type: "image_url",
			image_url: { url: `data:image/png;base64,${"P".repeat(100)}` },
		});
	});

	it("shows what the server says when a request is too large", async () => {
		refuse = true;
		const said = await ask([]).then(
			(result) => JSON.stringify(result),
			(error: Error) => error.message,
		);
		expect(said).toContain("This made-up server takes at most 4 MB.");
		expect(bodies).toHaveLength(1);
	});

	it("doesn't hold a turn up for a slow list, and asks once for turns that start together", async () => {
		limits = { max_request_bytes: 4 * MB };
		listDelayMs = 400;
		const started = Date.now();
		expect(
			await Promise.all([
				readModelMediaLimits(configFor(), { waitMs: 30 }),
				readModelMediaLimits(configFor(), { waitMs: 30 }),
			]),
		).toEqual([undefined, undefined]);
		expect(Date.now() - started).toBeLessThan(350);
		expect(await readModelMediaLimits(configFor())).toEqual({
			maxRequestBytes: 4 * MB,
		});
		expect(lists).toBe(1);
	});

	it("keeps the last answer when the server is gone, and asks only servers of the user's own", async () => {
		limits = { max_request_bytes: 4 * MB };
		await readModelMediaLimits(configFor());
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
		expect(await readModelMediaLimits(configFor(), { freshMs: 0 })).toEqual({
			maxRequestBytes: 4 * MB,
		});
		expect(
			await readModelMediaLimits({ ...configFor(), providerId: "anthropic" }),
		).toBeUndefined();
		expect(
			await readModelMediaLimits({ ...configFor(), baseUrl: undefined }),
		).toBeUndefined();
	});

	it("lets read_files read a picture as large as the server takes, in a format it takes", async () => {
		const dir = mkdtempSync(join(tmpdir(), "media-limits-"));
		try {
			const large = join(dir, "large.png");
			const webp = join(dir, "small.webp");
			writeFileSync(large, Buffer.alloc(12 * MB));
			writeFileSync(webp, "x");
			const read = (path: string, mediaLimits?: unknown) =>
				createFileReadExecutor()({ path }, {
					metadata: { modelSupportsImages: true, mediaLimits },
				} as unknown as AgentToolContext);
			const told = {
				maxRequestBytes: 64 * MB,
				image: { maxBytes: 48 * MB, mediaTypes: ["image/png"] },
			};
			await expect(read(large)).rejects.toThrow("too large");
			expect(await read(large, told)).toMatchObject([{}, { type: "image" }]);
			expect(await read(webp)).toMatchObject([{}, { type: "image" }]);
			await expect(read(webp, told)).rejects.toThrow(
				"does not take image/webp",
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
