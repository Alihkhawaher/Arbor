// Fork: the Settings tab.
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { SettingsTabView } from "./SettingsTabView"

const state = vi.hoisted(() => ({
	settingsNavigation: undefined as { target?: string; modelTab?: string; seq: number } | undefined,
	navigateToSettings: vi.fn(),
	navigateToSettingsModelPicker: vi.fn(),
	settingsNavigationRequest: undefined,
}))
const closeSettingsTab = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock("@/context/ExtensionStateContext", () => ({ useExtensionState: () => state }))
vi.mock("@/services/grpc-client", () => ({ UiServiceClient: { closeSettingsTab } }))
vi.mock("./SettingsView", () => ({
	default: ({ onDone }: { onDone: () => void }) => (
		<button onClick={onDone} type="button">
			Done
		</button>
	),
}))

describe("the Settings tab", () => {
	it("goes to each section a chat asks for, once", () => {
		state.settingsNavigation = { target: "terminal", seq: 1 }
		const { rerender } = render(<SettingsTabView />)
		expect(state.navigateToSettings).toHaveBeenCalledWith("terminal")
		rerender(<SettingsTabView />)
		expect(state.navigateToSettings).toHaveBeenCalledTimes(1)

		state.settingsNavigation = { target: "api-config", modelTab: "free", seq: 2 }
		rerender(<SettingsTabView />)
		expect(state.navigateToSettingsModelPicker).toHaveBeenCalledWith({ targetSection: "api-config", initialModelTab: "free" })

		state.settingsNavigation = { target: "no-such-section", seq: 3 }
		rerender(<SettingsTabView />)
		expect(state.navigateToSettings).toHaveBeenLastCalledWith(undefined)
	})

	it("closes with Done", () => {
		render(<SettingsTabView />)
		fireEvent.click(screen.getByText("Done"))
		expect(closeSettingsTab).toHaveBeenCalled()
	})
})
