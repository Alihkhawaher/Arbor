// Fork: start_session and list_models (fork-session-start.ts), with made-up providers and a made-up start.
import { describe, expect, it } from "vitest"
import { createSessionStartTools, modelSelection, type SessionStartDeps } from "./fork-session-start"
import { sessionSayTool } from "./fork-tool-display"

const context = (sessionId = "caller-1") => ({ sessionId, agentId: "a", conversationId: sessionId, iteration: 1 }) as never

function tools(overrides: Partial<SessionStartDeps> = {}) {
	const started: Array<Record<string, unknown>> = []
	const deps: SessionStartDeps = {
		providers: () => [
			{ id: "openrouter", name: "OpenRouter", model: "made-up/router-model" },
			{ id: "openai-compatible", name: "OpenAI Compatible, local", model: "made-up-local", local: true },
		],
		current: () => ({ provider: "openai", model: "made-up-local" }),
		models: async (provider) =>
			provider === "openrouter"
				? [
						{ id: "made-up/alpha", contextWindow: 200_000 },
						{ id: "made-up/beta-coder", contextWindow: 64_000 },
					]
				: [{ id: "made-up-local" }],
		start: async (request) => {
			started.push(request as unknown as Record<string, unknown>)
			return `new-${started.length}`
		},
		...overrides,
	}
	const [listModels, startSession] = createSessionStartTools(deps)
	return { listModels, startSession, started }
}

describe("start_session", () => {
	it("runs on the caller's provider and model when none is given", async () => {
		const { startSession, started } = tools()
		const answer = String(await startSession.execute({ message: "Check the made-up page" } as never, context()))
		expect(answer).toContain("Started session new-1 on openai, made-up-local")
		expect(started[0]).toMatchObject({ callerId: "caller-1", message: "Check the made-up page", show: false })
		expect(started[0].selection).toBeUndefined()
	})

	it("runs on the provider and model it is given, in Plan and Act", async () => {
		const { startSession, started } = tools()
		await startSession.execute({ message: "Review it", provider: "openrouter", model: "made-up/alpha" } as never, context())
		expect(started[0].selection).toEqual(modelSelection("openrouter", "made-up/alpha"))
		expect(started[0].selection).toMatchObject({
			actModeApiProvider: "openrouter",
			planModeApiProvider: "openrouter",
			actModeOpenRouterModelId: "made-up/alpha",
			planModeOpenRouterModelId: "made-up/alpha",
		})
	})

	it("takes a provider's saved model, and knows a provider by either of its names", async () => {
		const { startSession, started } = tools()
		await startSession.execute({ message: "x", provider: "openrouter" } as never, context())
		expect(started[0].selection).toMatchObject({ actModeOpenRouterModelId: "made-up/router-model" })
		await startSession.execute({ message: "y", provider: "openai" } as never, context())
		expect(started[1].selection).toMatchObject({ actModeApiProvider: "openai", actModeOpenAiModelId: "made-up-local" })
	})

	it("starts a session on an Omni Server beside one on OpenAI Compatible", async () => {
		const { startSession, listModels, started } = tools({
			providers: () => [
				{ id: "openai-compatible", name: "OpenAI Compatible", model: "gate/made-up" },
				{ id: "omni", name: "Omni Server", model: "made-up-chat", local: true },
			],
		})
		await startSession.execute({ message: "x", provider: "omni" } as never, context())
		expect(started[0].selection).toEqual({
			actModeApiProvider: "omni",
			planModeApiProvider: "omni",
			actModeApiModelId: "made-up-chat",
			planModeApiModelId: "made-up-chat",
		})
		expect(String(await listModels.execute({} as never, context()))).toContain(
			"- omni (Omni Server, on this computer or network): saved model made-up-chat",
		)
	})

	it("refuses a provider that isn't set up, and lists those that are", async () => {
		const { startSession } = tools()
		await expect(startSession.execute({ message: "x", provider: "made-up-cloud" } as never, context())).rejects.toThrow(
			/"made-up-cloud" is not set up[\s\S]*- openrouter/,
		)
	})

	it("can't start sessions without end", async () => {
		const { startSession } = tools()
		for (let i = 0; i < 5; i++) {
			await startSession.execute({ message: `job ${i}` } as never, context())
		}
		await expect(startSession.execute({ message: "one more" } as never, context())).rejects.toThrow(/Wait for their answers/)
		await expect(startSession.execute({ message: "other caller" } as never, context("caller-2"))).resolves.toContain(
			"Started",
		)
	})
})

describe("list_models", () => {
	it("lists the providers set up, and the caller's own", async () => {
		const { listModels } = tools()
		const answer = String(await listModels.execute({} as never, context()))
		expect(answer).toContain("You run on openai, model made-up-local.")
		expect(answer).toContain("- openrouter (OpenRouter): saved model made-up/router-model")
		expect(answer).toContain("on this computer or network")
	})

	it("lists a provider's models, filtered", async () => {
		const { listModels } = tools()
		const answer = String(await listModels.execute({ provider: "openrouter", filter: "coder" } as never, context()))
		expect(answer).toContain("1 model(s) of openrouter")
		expect(answer).toContain("- made-up/beta-coder (64k context)")
		expect(answer).not.toContain("alpha")
	})
})

describe("the session rows", () => {
	it("say whom a session starts or messages, and on which model", () => {
		expect(
			sessionSayTool("start_session", {
				title: "Reviewer",
				provider: "openrouter",
				model: "made-up/alpha",
				message: "Review it",
			}),
		).toEqual({
			tool: "forkSession",
			path: "start_session",
			content: "Reviewer · on openrouter, made-up/alpha\nReview it",
		})
		expect(sessionSayTool("send_to_session", { session_id: "s2", message: "Done" }).content).toBe("to s2\nDone")
		expect(sessionSayTool("continue_later", { minutes: 10, note: "check the build" }).content).toBe(
			"in 10 min: check the build",
		)
	})
})
