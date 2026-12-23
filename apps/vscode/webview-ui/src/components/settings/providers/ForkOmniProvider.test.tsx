// Fork: the Omni Server's page: its address and key, the chat models of its list, what is wrong, and the media models.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ChangeEventHandler, ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ForkOmniProvider } from "./ForkOmniProvider"

const mocks = vi.hoisted(() => ({
	commitSelection: vi.fn(async (..._args: unknown[]) => undefined),
	write: vi.fn(async (..._args: unknown[]) => undefined),
	refresh: vi.fn(async () => undefined),
	getMediaModels: vi.fn(),
	useProviderConfig: vi.fn(),
	useProviderModels: vi.fn(),
}))

vi.mock("@/hooks/useProviderConfig", () => ({
	fromProtobufProviderModelOverrides: (overrides?: object) => (overrides ? { ...overrides } : undefined),
	useProviderConfig: mocks.useProviderConfig,
}))
vi.mock("@/hooks/useProviderModels", () => ({ useProviderModels: mocks.useProviderModels }))
vi.mock("@/services/grpc-client", () => ({
	UiServiceClient: { getMediaModels: mocks.getMediaModels, setMediaModel: vi.fn(async () => ({})) },
}))
vi.mock("../ReasoningEffortSelector", () => ({ default: () => <div>effort</div> }))
vi.mock("../common/ModelInfoView", () => ({ ModelInfoView: () => <div>info</div> }))
vi.mock("../common/ApiKeyField", () => ({
	ApiKeyField: ({ label, onChange }: { label: string; onChange: (value: string) => void }) => (
		<input aria-label={label} onChange={(event) => onChange(event.target.value)} />
	),
}))
vi.mock("../common/DebouncedTextField", () => ({
	DebouncedTextField: (props: {
		children?: ReactNode
		initialValue: string
		onChange: (value: string) => void
		placeholder?: string
	}) => (
		<label>
			{props.children}
			<input
				defaultValue={props.initialValue}
				onChange={(event) => props.onChange(event.target.value)}
				placeholder={props.placeholder}
			/>
		</label>
	),
}))
vi.mock("@vscode/webview-ui-toolkit/react", () => ({
	VSCodeButton: ({ appearance: _, ...props }: Record<string, unknown>) => <button type="button" {...props} />,
	VSCodeDropdown: ({
		children,
		value,
		onChange,
		"aria-label": label,
	}: {
		children: ReactNode
		value: string
		onChange: ChangeEventHandler<HTMLSelectElement>
		"aria-label": string
	}) => (
		<select aria-label={label} onChange={onChange} value={value}>
			{children}
		</select>
	),
	VSCodeOption: ({ children, value }: { children: ReactNode; value: string }) => <option value={value}>{children}</option>,
	VSCodeCheckbox: ({
		children,
		checked,
		onChange,
	}: {
		children: ReactNode
		checked: boolean
		onChange: ChangeEventHandler<HTMLInputElement>
	}) => (
		<label>
			<input checked={checked} onChange={onChange} type="checkbox" />
			{children}
		</label>
	),
}))

const LISTED = {
	"gate/made-up-chat": { name: "gate/made-up-chat", contextWindow: 48_000, supportsPromptCache: false, supportsImages: true },
	"gate/plain": { name: "gate/plain", contextWindow: 128_000, supportsPromptCache: false },
}

function show(options: { config?: object; models?: object; error?: string; isLoading?: boolean; isPopup?: boolean } = {}) {
	mocks.useProviderConfig.mockReturnValue({
		config: { baseUrl: "http://made-up.test:9/v1", actSelection: { modelId: "gate/made-up-chat" }, ...options.config },
		write: mocks.write,
		commitSelection: mocks.commitSelection,
		reasoningEffort: null,
	})
	mocks.useProviderModels.mockReturnValue({
		models: options.models ?? LISTED,
		error: options.error,
		isLoading: options.isLoading ?? false,
		refresh: mocks.refresh,
		fingerprint: "made-up",
	})
	return render(<ForkOmniProvider currentMode="act" isPopup={options.isPopup} showModelOptions={false} />)
}

const choices = () => [...(screen.getByLabelText("Chat model") as HTMLSelectElement).options].map((option) => option.value)

describe("the Omni Server's page", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		mocks.getMediaModels.mockResolvedValue({
			value: JSON.stringify({
				server: { imageModel: "gate/pictures" },
				listed: ["gate/pictures", "gate/speech"],
				auto: true,
			}),
		})
	})
	afterEach(() => vi.useRealTimers())

	it("offers the chat models of the server's list, by their ids as listed", async () => {
		show()
		expect(choices()).toEqual(["gate/made-up-chat", "gate/plain", "__other__"])
		expect((screen.getByLabelText("Chat model") as HTMLSelectElement).value).toBe("gate/made-up-chat")
		fireEvent.change(screen.getByLabelText("Chat model"), { target: { value: "gate/plain" } })
		expect(mocks.commitSelection).toHaveBeenCalledWith("act", { providerId: "omni", modelId: "gate/plain" })
		await screen.findByTestId("fork-media-models")
	})

	it("saves the address and the key as its own, and then loads that server's list", async () => {
		vi.useFakeTimers()
		show()
		fireEvent.change(screen.getByLabelText("Server address"), { target: { value: " http://other.test:9/v1 " } })
		expect(mocks.write).toHaveBeenCalledWith({ baseUrl: "http://other.test:9/v1" })
		expect(mocks.refresh).not.toHaveBeenCalled()
		await act(async () => await vi.advanceTimersByTimeAsync(600))
		expect(mocks.refresh).toHaveBeenCalledTimes(1)
		fireEvent.change(screen.getByLabelText("API Key (optional)"), { target: { value: "made-up-key" } })
		expect(mocks.write).toHaveBeenCalledWith({ apiKey: "made-up-key" })
		await act(async () => await vi.advanceTimersByTimeAsync(600))
		expect(mocks.refresh).toHaveBeenCalledTimes(2)
	})

	it("has a refresh button that says how many came back", async () => {
		show()
		await act(async () => fireEvent.click(screen.getByLabelText("Refresh the model list")))
		expect(mocks.refresh).toHaveBeenCalledTimes(1)
		expect(screen.getByRole("status").textContent).toBe("2 chat models")
		// The media models are read again with it.
		await waitFor(() => expect(mocks.getMediaModels).toHaveBeenCalledTimes(2))
	})

	it("says what is wrong, and still takes a model's id", () => {
		show({ models: {}, error: "The server at http://made-up.test:9/v1 asks for an API key (HTTP 401)." })
		expect(screen.getByRole("alert").textContent).toMatch(/asks for an API key/)
		fireEvent.change(screen.getByPlaceholderText("Model ID, as the server knows it"), { target: { value: "typed" } })
		expect(mocks.commitSelection).toHaveBeenCalledWith("act", { providerId: "omni", modelId: "typed" })
	})

	it("says that a server lists no chat models, and shows a chosen model it doesn't list", () => {
		const first = show({ models: {} })
		expect(screen.getByText("The server lists no chat models.")).toBeTruthy()
		first.unmount()
		show({ config: { actSelection: { modelId: "gone" } } })
		expect(screen.getByText("gone (not in the list)")).toBeTruthy()
	})

	it("shows the media models of the same server, and one set for another server", async () => {
		mocks.getMediaModels.mockResolvedValue({
			value: JSON.stringify({
				imageModel: "elsewhere",
				server: { imageModel: "gate/pictures", speechModel: "gate/speech" },
				listed: ["gate/pictures", "gate/speech"],
				auto: true,
			}),
		})
		const { container } = show()
		await screen.findByTestId("fork-media-models")
		expect(screen.getByLabelText("Speech").getAttribute("placeholder")).toBe("gate/speech (picked from the server's list)")
		expect(screen.getByText(/not on this server, which uses gate\/pictures/)).toBeTruthy()
		expect([...container.querySelectorAll("datalist option")].map((option) => option.getAttribute("value"))).toEqual([
			"gate/pictures",
			"gate/speech",
		])
	})

	it("keeps the media models out of the small popup", () => {
		show({ isPopup: true })
		expect(screen.queryByTestId("fork-media-models")).toBeNull()
		expect(mocks.getMediaModels).not.toHaveBeenCalled()
	})

	it("starts from the list's context size, and builds each change on the one before", async () => {
		show()
		fireEvent.click(screen.getByText("Model Configuration"))
		const size = screen.getByLabelText("Context Window Size") as HTMLInputElement
		expect(size.value).toBe("48000")
		await act(async () => {
			fireEvent.change(size, { target: { value: "16000" } })
			fireEvent.change(screen.getByLabelText("Max Output Tokens"), { target: { value: "2000" } })
		})
		expect(mocks.commitSelection.mock.calls.map(([, selection]) => (selection as { overrides: object }).overrides)).toEqual([
			{ contextWindow: 16_000 },
			{ contextWindow: 16_000, maxTokens: 2_000 },
		])
		await act(async () => fireEvent.change(size, { target: { value: "many" } }))
		expect(screen.getByRole("alert").textContent).toMatch(/must be a number/)
		expect(mocks.commitSelection).toHaveBeenCalledTimes(2)
	})
})
