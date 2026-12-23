import type { ClineMessage } from "@shared/ExtensionMessage"
import { CLINE_API_KEY_NEEDED_MESSAGE, CLINE_PASS_GONE_MESSAGE } from "@shared/utils/cline"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import ErrorRow from "./ErrorRow"

const mockNavigateToSettingsModelPicker = vi.hoisted(() => vi.fn())
const mockNavigateToSettings = vi.hoisted(() => vi.fn())
const mockApiConfiguration = vi.hoisted(() => ({ planModeApiProvider: "cline", actModeApiProvider: "cline" }))

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		apiConfiguration: mockApiConfiguration,
		mode: "act",
		providerModelsByProvider: {},
		startProviderModelsRequest: vi.fn(),
		applyProviderModelsResponse: vi.fn(),
		navigateToSettingsModelPicker: mockNavigateToSettingsModelPicker,
		navigateToSettings: mockNavigateToSettings,
	}),
}))

vi.mock("@/services/grpc-client", () => ({
	ModelsServiceClient: {
		commitModelSelection: vi.fn().mockResolvedValue({}),
		resolveProviderModels: vi.fn().mockResolvedValue({ providerId: "cline", models: {} }),
	},
}))

// Mock ClineError
vi.mock("../../../../src/services/error/ClineError", () => ({
	ClineError: {
		parse: vi.fn(),
	},
	ClineErrorType: {
		RateLimit: "rateLimit",
		Auth: "auth",
		ClineFreeModelLimit: "clineFreeModelLimit",
		ClineFreePromotionEnded: "clineFreePromotionEnded",
		QuotaExceeded: "quotaExceeded",
		NotFound: "notFound",
	},
	MODEL_NOT_FOUND_GUIDANCE: "Check the model ID and base URL in API Configuration settings.",
}))

describe("ErrorRow", () => {
	const mockMessage: ClineMessage = {
		ts: 123456789,
		type: "say",
		say: "error",
		text: "Test error message",
	}

	beforeEach(() => {
		vi.clearAllMocks()
	})

	it("renders basic error message", () => {
		render(<ErrorRow errorType="error" message={mockMessage} />)

		expect(screen.getByText("Test error message")).toBeInTheDocument()
	})

	it("renders mistake limit reached error", () => {
		const mistakeMessage = { ...mockMessage, text: "Mistake limit reached" }
		render(<ErrorRow errorType="mistake_limit_reached" message={mistakeMessage} />)

		expect(screen.getByText("Mistake limit reached")).toBeInTheDocument()
	})

	it("renders diff error", () => {
		render(<ErrorRow errorType="diff_error" message={mockMessage} />)

		expect(
			screen.getByText("The model used search patterns that don't match anything in the file. Retrying..."),
		).toBeInTheDocument()
	})

	it("renders clineignore error", () => {
		const clineignoreMessage = { ...mockMessage, text: "/path/to/file.txt" }
		render(<ErrorRow errorType="clineignore_error" message={clineignoreMessage} />)

		expect(screen.getByText(/Cline tried to access/)).toBeInTheDocument()
		expect(screen.getByText("/path/to/file.txt")).toBeInTheDocument()
	})

	describe("API error handling", () => {
		it.each([
			[
				"an insufficient-credits error",
				"cline",
				{ current_balance: 0, message: "You have run out of credits.", buy_credits_url: "https://app.cline.bot" },
				"You have run out of credits.",
			],
			[
				"a ClinePass limit error",
				"cline-pass",
				{ message: "You have reached your weekly Clinepass limit." },
				"You have reached your weekly Clinepass limit.",
			],
		])("shows %s of an old chat as plain text", async (_case, providerId, details, expected) => {
			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue({
				message: "raw",
				providerId,
				isErrorType: vi.fn(() => false),
				_error: { details },
			} as any)

			render(<ErrorRow apiRequestFailedMessage="raw error" errorType="error" message={mockMessage} />)

			expect(screen.getByText(expected)).toHaveClass("text-error")
			expect(screen.queryByRole("button")).not.toBeInTheDocument()
			expect(screen.queryByRole("link")).not.toBeInTheDocument()
		})

		it("keeps the generic row for another provider's balance error", async () => {
			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue({
				message: "Not enough credits available",
				providerId: "zai",
				isErrorType: vi.fn(() => false),
				_error: { code: "insufficient_credits", providerId: "zai", details: { current_balance: 0 } },
			} as any)

			render(<ErrorRow apiRequestFailedMessage="Insufficient credits error" errorType="error" message={mockMessage} />)

			expect(screen.getByText(/\[zai\]/)).toBeInTheDocument()
		})

		it("renders rate limit error with request ID", async () => {
			const mockClineError = {
				message: "Rate limit exceeded",
				isErrorType: vi.fn((type) => type === "rateLimit"),
				_error: {
					request_id: "req_123456",
				},
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(<ErrorRow apiRequestFailedMessage="Rate limit exceeded" errorType="error" message={mockMessage} />)

			expect(screen.getByText("Rate limit exceeded")).toBeInTheDocument()
			expect(screen.getByText("Request ID: req_123456")).toBeInTheDocument()
		})

		it("renders quota exceeded error", async () => {
			const mockClineError = {
				message: "Inference cap reached",
				isErrorType: vi.fn((type) => type === "quotaexceeded"),
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(<ErrorRow apiRequestFailedMessage="The message" errorType="error" message="" />)
			expect(screen.getByText("Inference cap reached")).toBeInTheDocument()
		})

		it("renders a daily free model limit without usage-billing guidance", async () => {
			const limitMessage = "Daily free limit reached on model deepseek/deepseek-v4-flash. Try again in 23h 59m"
			const mockClineError = {
				message: limitMessage,
				isErrorType: vi.fn((type) => type === "clineFreeModelLimit"),
				providerId: "cline",
				_error: { message: limitMessage },
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(<ErrorRow apiRequestFailedMessage={limitMessage} errorType="error" message={mockMessage} />)

			expect(screen.getByTestId("cline-free-model-limit-error")).toBeInTheDocument()
			expect(screen.getByText(/You've reached today's free usage limit for this model/)).toBeInTheDocument()
			expect(screen.getByText(/Try again in 23h 59m/)).toBeInTheDocument()
			expect(screen.queryByText(limitMessage)).not.toBeInTheDocument()
			expect(screen.queryByText(/deepseek-v4-flash/i)).not.toBeInTheDocument()
		})

		it("renders the promotion-ended card with a route into the model picker", async () => {
			const rawMessage = "Error 404: Model not found"
			const mockClineError = {
				message: rawMessage,
				isErrorType: vi.fn((type) => type === "clineFreePromotionEnded"),
				providerId: "cline",
				modelId: "cline-free/glm-5",
				_error: { message: rawMessage },
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(<ErrorRow apiRequestFailedMessage={rawMessage} errorType="error" message={mockMessage} />)

			expect(screen.getByTestId("cline-free-promotion-ended-error")).toBeInTheDocument()
			expect(screen.getByText("Free model promotion ended")).toBeInTheDocument()
			expect(screen.getByText(/no longer available/)).toBeInTheDocument()
			// The raw backend message is replaced by the dedicated copy.
			expect(screen.queryByText(rawMessage)).not.toBeInTheDocument()

			fireEvent.click(screen.getByText("Select a Model"))
			expect(mockNavigateToSettingsModelPicker).toHaveBeenCalledWith({ targetSection: "api-config" })
		})

		it("says the API key was not accepted on a cline auth error, with a way to Settings", async () => {
			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue({
				message: "Authentication failed",
				isErrorType: vi.fn((type) => type === "auth"),
				providerId: "cline",
				_error: {},
			} as any)

			render(<ErrorRow apiRequestFailedMessage="Authentication failed" errorType="error" message={mockMessage} />)

			expect(
				screen.getByText("Cline did not accept the API key. Check it in Settings, or choose another provider."),
			).toBeInTheDocument()
			fireEvent.click(screen.getByRole("button", { name: "Open settings" }))
			expect(mockNavigateToSettings).toHaveBeenCalledWith("api-config")
		})

		it("says that a Cline API key is needed when the task started without one", async () => {
			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue({
				message: CLINE_API_KEY_NEEDED_MESSAGE,
				isErrorType: vi.fn((type) => type === "auth"),
				providerId: "cline",
				_error: { message: CLINE_API_KEY_NEEDED_MESSAGE, status: 401 },
			} as any)

			render(<ErrorRow apiRequestFailedMessage="serialized error" errorType="error" message={mockMessage} />)

			expect(screen.getByText(CLINE_API_KEY_NEEDED_MESSAGE)).toBeInTheDocument()
			expect(screen.queryByText(/did not accept the API key/)).not.toBeInTheDocument()
			fireEvent.click(screen.getByRole("button", { name: "Open settings" }))
			expect(mockNavigateToSettings).toHaveBeenCalledWith("api-config")
		})

		it("shows that ClinePass is gone as plain text, with a way to Settings", () => {
			render(<ErrorRow errorType="error" message={{ ...mockMessage, text: CLINE_PASS_GONE_MESSAGE }} />)

			expect(screen.getByText(CLINE_PASS_GONE_MESSAGE)).toBeInTheDocument()
			fireEvent.click(screen.getByRole("button", { name: "Open settings" }))
			expect(mockNavigateToSettings).toHaveBeenCalledWith("api-config")
		})

		it("renders a 404 as the real message plus model/endpoint guidance, never the API key message", async () => {
			const rawMessage = 'model "qwen3-coder" not found'
			const mockClineError = {
				message: rawMessage,
				isErrorType: vi.fn((type) => type === "notFound"),
				providerId: "openai-compatible",
				_error: { message: rawMessage, status: 404 },
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(<ErrorRow apiRequestFailedMessage={rawMessage} errorType="error" message={mockMessage} />)

			expect(screen.getByText(rawMessage)).toBeInTheDocument()
			expect(screen.getByText(/The model or endpoint was not found/)).toBeInTheDocument()
			expect(screen.getByText(/Check the model ID and base URL/)).toBeInTheDocument()
			expect(screen.queryByText(/did not accept the API key/)).not.toBeInTheDocument()
		})

		it("does not repeat guidance the host already appended to a not-found message", async () => {
			const rawMessage = "Model not found Check the model ID and base URL in API Configuration settings."
			const mockClineError = {
				message: rawMessage,
				isErrorType: vi.fn((type) => type === "notFound"),
				providerId: "cline",
				_error: { message: rawMessage, status: 404 },
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(<ErrorRow apiRequestFailedMessage={rawMessage} errorType="error" message={mockMessage} />)

			expect(screen.getAllByText(/Check the model ID and base URL/)).toHaveLength(1)
			expect(screen.queryByText(/The model or endpoint was not found/)).not.toBeInTheDocument()
		})

		it("renders a 404 from the cline provider as the real message, not the API key message", async () => {
			const rawMessage = "Error 404: Model not found"
			const mockClineError = {
				message: rawMessage,
				isErrorType: vi.fn((type) => type === "notFound"),
				providerId: "cline",
				_error: { message: rawMessage, status: 404 },
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(<ErrorRow apiRequestFailedMessage={rawMessage} errorType="error" message={mockMessage} />)

			expect(screen.getByText(rawMessage)).toBeInTheDocument()
			expect(screen.queryByText(/did not accept the API key/)).not.toBeInTheDocument()
		})

		it("adds PowerShell advice, without a link, when the error mentions PowerShell", async () => {
			const mockClineError = {
				message: "PowerShell is not recognized as an internal or external command",
				isErrorType: vi.fn(() => false),
				_error: {},
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(
				<ErrorRow
					apiRequestFailedMessage="PowerShell is not recognized as an internal or external command"
					errorType="error"
					message={mockMessage}
				/>,
			)

			expect(screen.getByText(/PowerShell is not recognized/)).toBeInTheDocument()
			expect(screen.getByText(/Check that PowerShell is installed/)).toBeInTheDocument()
			expect(screen.queryByRole("link")).not.toBeInTheDocument()
		})

		it("handles apiReqStreamingFailedMessage instead of apiRequestFailedMessage", async () => {
			const mockClineError = {
				message: "Streaming failed",
				isErrorType: vi.fn(() => false),
				_error: {},
			}

			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(mockClineError as any)

			render(<ErrorRow apiReqStreamingFailedMessage="Streaming failed" errorType="error" message={mockMessage} />)

			expect(screen.getByText("Streaming failed")).toBeInTheDocument()
		})

		it("falls back to regular error message when ClineError.parse returns null", async () => {
			const { ClineError } = await import("../../../../src/services/error/ClineError")
			vi.mocked(ClineError.parse).mockReturnValue(undefined)

			render(<ErrorRow apiRequestFailedMessage="Some API error" errorType="error" message={mockMessage} />)

			// When ClineError.parse returns null, we display the raw error message for non-Cline providers
			// Since clineError is undefined, it is not a Cline provider, so we show the raw apiRequestFailedMessage
			expect(screen.getByText("Some API error")).toBeInTheDocument()
		})

		it("renders regular error message when no API error messages are provided", () => {
			render(<ErrorRow errorType="error" message={mockMessage} />)

			expect(screen.getByText("Test error message")).toBeInTheDocument()
		})
	})
})
