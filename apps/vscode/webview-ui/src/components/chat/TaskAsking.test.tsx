import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AskingSwitch, BypassNotice } from "./TaskAsking"

const mocks = vi.hoisted(() => ({
	state: { asking: undefined as "auto" | "bypass" | undefined },
	setTaskAsking: vi.fn(async (_request: { value: string }) => ({})),
}))
vi.mock("@/context/ExtensionStateContext", () => ({ useExtensionState: () => mocks.state }))
vi.mock("@/services/grpc-client", () => ({ StateServiceClient: { setTaskAsking: mocks.setTaskAsking } }))

const choice = (name: string) => screen.getByRole("radio", { name })

describe("AskingSwitch", () => {
	beforeEach(() => {
		mocks.state.asking = undefined
		mocks.setTaskAsking.mockClear()
	})

	it("shows Auto at first and asks the host for Bypass", () => {
		render(<AskingSwitch />)
		expect(choice("Auto").getAttribute("aria-checked")).toBe("true")
		fireEvent.click(choice("Auto"))
		expect(mocks.setTaskAsking).not.toHaveBeenCalled()
		fireEvent.click(choice("Bypass"))
		expect(mocks.setTaskAsking.mock.calls[0][0].value).toBe("bypass")
	})

	it("shows Bypass and goes back to Auto", () => {
		mocks.state.asking = "bypass"
		render(<AskingSwitch />)
		expect(choice("Bypass").getAttribute("aria-checked")).toBe("true")
		fireEvent.click(choice("Auto"))
		expect(mocks.setTaskAsking.mock.calls[0][0].value).toBe("auto")
	})

	it("warns that AI can make mistakes", () => {
		render(<BypassNotice />)
		expect(screen.getByRole("note").textContent).toContain("AI can make mistakes")
	})
})
