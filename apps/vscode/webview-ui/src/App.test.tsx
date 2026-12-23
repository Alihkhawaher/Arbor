import { render, screen } from "@testing-library/react"
import type { PropsWithChildren } from "react"
import { describe, expect, it, vi } from "vitest"
import App from "./App"
import { useExtensionState } from "./context/ExtensionStateContext"

vi.mock("./Providers", () => ({ Providers: ({ children }: PropsWithChildren) => <>{children}</> }))
vi.mock("./context/ExtensionStateContext", () => ({ useExtensionState: vi.fn() }))
vi.mock("./components/onboarding/ProviderSetupView", () => ({ default: () => <div>Provider setup</div> }))
vi.mock("./components/chat/ChatView", () => ({ default: () => <div>The chat</div> }))

function renderFirstRun(state = {}) {
	vi.mocked(useExtensionState).mockReturnValue({
		didHydrateState: true,
		showWelcome: true,
		...state,
	} as unknown as ReturnType<typeof useExtensionState>)
	render(<App />)
}

describe("App first run", () => {
	it("shows an open task before a model is set up", () => {
		renderFirstRun({ currentTaskItem: { id: "example" } })
		expect(screen.queryByText("Provider setup")).toBeNull()
		expect(screen.getByText("The chat")).toBeInTheDocument()
	})

	it("uses provider setup", () => {
		renderFirstRun()
		expect(screen.getByText("Provider setup")).toBeInTheDocument()
	})
})
