import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import ApiOptions from "./ApiOptions"

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		apiConfiguration: { planModeApiProvider: "cline", actModeApiProvider: "cline" },
		planActSeparateModelsSetting: false,
	}),
}))
vi.mock("@/hooks/useProviderListings", () => ({
	useProviderListings: () => ({ providers: [], isLoading: false, error: undefined, refresh: vi.fn() }),
}))
vi.mock("@/hooks/useProviderConfig", () => ({
	useProviderConfig: () => ({ config: undefined, write: vi.fn(), commitSelection: vi.fn() }),
}))
vi.mock("./ClineModelPicker", () => ({ default: () => <div>Model picker</div> }))

describe("ApiOptions with the cline provider", () => {
	it("asks for an API key and offers the models", () => {
		render(<ApiOptions currentMode="act" showModelOptions={true} />)

		expect(screen.getByText("Cline API Key")).toBeInTheDocument()
		expect(screen.getByText("Model picker")).toBeInTheDocument()
	})
})
