// Fork: the model of one session, chosen in its own tab.
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { SessionModelView } from "./SessionModelView"

const state = vi.hoisted(() => ({
	settingsInitialModelTab: undefined,
	sessionModelLocal: false,
	sessionModel: { family: "openrouter", label: "OpenRouter", modelId: "made-up/model" } as
		| { family: string; label: string; modelId?: string }
		| undefined,
}))
vi.mock("@/context/ExtensionStateContext", () => ({ useExtensionState: () => state }))
vi.mock("./sections/ApiConfigurationSection", () => ({ default: () => <div>provider and model</div> }))
vi.mock("./sections/LocalModelsSection", () => ({ default: () => <div>local models</div> }))

describe("the model of this session", () => {
	it("says what the session runs on and that other sessions keep theirs", () => {
		render(<SessionModelView onDone={() => {}} />)
		expect(screen.getByText("Model for this session")).toBeTruthy()
		expect(screen.getByTestId("session-model-note").textContent).toContain("Now: OpenRouter, made-up/model.")
		expect(screen.getByTestId("session-model-note").textContent).toContain("Other sessions keep their own")
		expect(screen.getByText("provider and model")).toBeTruthy()
	})

	it("shows the local models list for a local runtime, and closes with Done", () => {
		state.sessionModelLocal = true
		state.sessionModel = undefined
		const onDone = vi.fn()
		render(<SessionModelView onDone={onDone} />)
		expect(screen.getByText("local models")).toBeTruthy()
		expect(screen.getByTestId("session-model-note").textContent).not.toContain("Now:")
		fireEvent.click(screen.getByText("Done"))
		expect(onDone).toHaveBeenCalled()
	})
})
