import { act, render, screen } from "@testing-library/react"
import type { PropsWithChildren } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import App from "./App"

const streams = vi.hoisted(() => new Map<string, { onResponse: (response: unknown) => void }>())

// Every service call: a subscription is kept so the test can push to it, the rest resolve to nothing.
vi.mock("./services/grpc-client", () => {
	const client = () =>
		new Proxy(
			{},
			{
				get: (_target, method: string) => {
					if (method.startsWith("subscribe")) {
						return (_request: unknown, stream: { onResponse: (response: unknown) => void }) => {
							streams.set(method, stream)
							return () => {}
						}
					}
					return () => Promise.resolve({})
				},
			},
		)
	return {
		FileServiceClient: client(),
		McpServiceClient: client(),
		ModelsServiceClient: client(),
		StateServiceClient: client(),
		UiServiceClient: client(),
	}
})
vi.mock("./Providers", async () => {
	const { ExtensionStateContextProvider } = await import("./context/ExtensionStateContext")
	return {
		Providers: ({ children }: PropsWithChildren) => <ExtensionStateContextProvider>{children}</ExtensionStateContextProvider>,
	}
})
vi.mock("./components/chat/ChatView", () => ({ default: () => <div>The chat</div> }))
vi.mock("./components/mcp/configuration/McpConfigurationView", () => ({ default: () => <div>MCP servers page</div> }))

describe("The MCP Servers command", () => {
	beforeEach(() => streams.clear())

	it("opens the MCP servers page", () => {
		render(<App />)
		act(() => streams.get("subscribeToState")?.onResponse({ stateJson: JSON.stringify({ welcomeViewCompleted: true }) }))
		expect(screen.queryByText("MCP servers page")).not.toBeInTheDocument()

		act(() => streams.get("subscribeToMcpButtonClicked")?.onResponse({}))

		expect(screen.getByText("MCP servers page")).toBeInTheDocument()
	})
})
