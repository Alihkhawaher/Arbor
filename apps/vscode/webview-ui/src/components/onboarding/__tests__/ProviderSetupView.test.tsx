import type { ApiConfiguration } from "@shared/api"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ApiOptions from "@/components/settings/ApiOptions"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { StateServiceClient } from "@/services/grpc-client"
import ProviderSetupView from "../ProviderSetupView"

vi.mock("@/context/ExtensionStateContext", () => ({ useExtensionState: vi.fn() }))
vi.mock("@/components/settings/ApiOptions", () => ({
	default: vi.fn(() => <div>Provider configuration</div>),
}))
vi.mock("@/components/mcp/configuration/McpConfigurationView", () => ({
	TabButton: ({ children, onClick }: any) => <button onClick={onClick}>{children}</button>,
}))
// Only these two calls are mocked, so any settings write during setup would throw.
vi.mock("@/services/grpc-client", () => ({
	StateServiceClient: {
		setWelcomeViewCompleted: vi.fn(),
		captureOnboardingProgress: vi.fn(),
	},
}))

const setShowWelcome = vi.fn()
const hideSettings = vi.fn()
const configure = (apiConfiguration?: Partial<ApiConfiguration>, separate = false) => {
	vi.mocked(useExtensionState).mockReturnValue({
		apiConfiguration,
		mode: "act",
		planActSeparateModelsSetting: separate,
		setShowWelcome,
		hideSettings,
	} as any)
}

beforeEach(() => {
	vi.clearAllMocks()
	vi.mocked(StateServiceClient.setWelcomeViewCompleted).mockResolvedValue({})
	vi.mocked(StateServiceClient.captureOnboardingProgress).mockResolvedValue({})
})

describe("ProviderSetupView", () => {
	it.each([undefined, "cline-pass"] as const)("requires a chosen provider instead of %s", (provider) => {
		configure({ planModeApiProvider: provider as any, actModeApiProvider: provider as any })
		render(<ProviderSetupView />)

		expect(screen.getByRole("heading", { name: "Welcome to Arbor" })).toBeInTheDocument()
		expect(screen.getByText("Connect a model provider to get started.")).toBeInTheDocument()
		expect(ApiOptions).toHaveBeenLastCalledWith(
			expect.objectContaining({ isOnboarding: true, showModelOptions: true }),
			expect.anything(),
		)
		expect(screen.queryByText(/Cline account|Sign in|Get Started for Free/)).not.toBeInTheDocument()
		fireEvent.click(screen.getByRole("button", { name: "Continue" }))
		expect(ApiOptions).toHaveBeenLastCalledWith(
			expect.objectContaining({ apiErrorMessage: "Choose a provider." }),
			expect.anything(),
		)
		expect(StateServiceClient.setWelcomeViewCompleted).not.toHaveBeenCalled()
	})

	it("needs an API key for the cline provider, and completes with one", async () => {
		configure({ planModeApiProvider: "cline", actModeApiProvider: "cline" })
		const { rerender } = render(<ProviderSetupView />)
		fireEvent.click(screen.getByRole("button", { name: "Continue" }))
		expect(StateServiceClient.setWelcomeViewCompleted).not.toHaveBeenCalled()

		configure({ planModeApiProvider: "cline", actModeApiProvider: "cline", clineApiKey: "test-key" })
		rerender(<ProviderSetupView />)
		fireEvent.click(screen.getByRole("button", { name: "Continue" }))
		await waitFor(() => expect(setShowWelcome).toHaveBeenCalledWith(false))
	})

	it("holds the validation error until Continue, then blocks missing configuration and invalid API keys", () => {
		configure()
		const { rerender } = render(<ProviderSetupView />)
		expect(ApiOptions).toHaveBeenLastCalledWith(expect.objectContaining({ apiErrorMessage: undefined }), expect.anything())
		fireEvent.click(screen.getByRole("button", { name: "Continue" }))
		expect(ApiOptions).toHaveBeenLastCalledWith(
			expect.objectContaining({ apiErrorMessage: "Choose a provider." }),
			expect.anything(),
		)
		expect(StateServiceClient.setWelcomeViewCompleted).not.toHaveBeenCalled()

		configure({ planModeApiProvider: "anthropic", actModeApiProvider: "anthropic", apiKey: "" })
		rerender(<ProviderSetupView />)
		expect(ApiOptions).toHaveBeenLastCalledWith(
			expect.objectContaining({ apiErrorMessage: expect.any(String) }),
			expect.anything(),
		)
		fireEvent.click(screen.getByRole("button", { name: "Continue" }))
		expect(StateServiceClient.setWelcomeViewCompleted).not.toHaveBeenCalled()
	})

	it("requires both modes and lets users configure each separately", () => {
		configure({ planModeApiProvider: "cline-pass" as any, actModeApiProvider: "anthropic", apiKey: "test-key" }, true)
		render(<ProviderSetupView />)
		fireEvent.click(screen.getByRole("button", { name: "Continue" }))
		expect(ApiOptions).toHaveBeenLastCalledWith(
			expect.objectContaining({ apiErrorMessage: "Plan: Choose a provider." }),
			expect.anything(),
		)
		expect(StateServiceClient.setWelcomeViewCompleted).not.toHaveBeenCalled()
		fireEvent.click(screen.getByRole("button", { name: "Plan Mode" }))
		expect(ApiOptions).toHaveBeenLastCalledWith(expect.objectContaining({ currentMode: "plan" }), expect.anything())
	})

	it("completes setup without changing an existing external configuration", async () => {
		configure({ planModeApiProvider: "anthropic", actModeApiProvider: "anthropic", apiKey: "test-key" })
		render(<ProviderSetupView />)
		fireEvent.click(screen.getByRole("button", { name: "Continue" }))
		await waitFor(() => expect(setShowWelcome).toHaveBeenCalledWith(false))
		expect(StateServiceClient.setWelcomeViewCompleted).toHaveBeenCalledWith({ value: true })
		expect(hideSettings).toHaveBeenCalled()
	})

	it("stays in onboarding and allows retry if saving fails", async () => {
		vi.mocked(StateServiceClient.setWelcomeViewCompleted).mockRejectedValueOnce(new Error("offline"))
		configure({ planModeApiProvider: "anthropic", actModeApiProvider: "anthropic", apiKey: "test-key" })
		render(<ProviderSetupView />)
		fireEvent.click(screen.getByRole("button", { name: "Continue" }))
		expect(await screen.findByRole("alert")).toHaveTextContent("Could not save setup")
		expect(setShowWelcome).not.toHaveBeenCalled()
		expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled()
	})
})
