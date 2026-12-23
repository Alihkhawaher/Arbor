import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { McpServiceClient } from "@/services/grpc-client"
import McpToolRow from "./McpToolRow"

vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		autoApprovalSettings: { actions: { useMcp: false } },
		setMcpServers: vi.fn(),
	}),
}))

vi.mock("@/services/grpc-client", () => ({
	McpServiceClient: { toggleToolAutoApprove: vi.fn(() => new Promise(() => {})) },
}))

describe("McpToolRow hint badge", () => {
	it("labels a tool the server declares read-only", () => {
		render(<McpToolRow serverName="jetbrains" tool={{ name: "get_file_text", annotations: { readOnlyHint: true } }} />)
		expect(screen.getByTestId("tool-hint-badge")).toHaveTextContent("read-only")
	})

	it("shows no badge for a tool the server declares as modifying", () => {
		render(<McpToolRow serverName="jetbrains" tool={{ name: "rename_refactoring", annotations: { readOnlyHint: false } }} />)
		expect(screen.queryByTestId("tool-hint-badge")).toBeNull()
	})

	it("shows no badge when the server declares nothing", () => {
		render(<McpToolRow serverName="blender" tool={{ name: "execute_blender_code" }} />)
		expect(screen.queryByTestId("tool-hint-badge")).toBeNull()
	})
})

describe("McpToolRow's tick to not ask again", () => {
	const toggle = vi.mocked(McpServiceClient.toggleToolAutoApprove)
	const row = (autoApprove: boolean) => <McpToolRow serverName="made up" tool={{ name: "change", autoApprove }} />
	const asked = () => toggle.mock.calls.map(([request]) => request.autoApprove)

	beforeEach(() => {
		toggle.mockClear()
	})

	it("is kept when the row is drawn again: before the answer, and while the server reconnects", () => {
		const { container, rerender } = render(row(false))
		const box = container.querySelector('[data-tool="change"]') as HTMLElement & { checked: boolean }
		fireEvent.click(box)
		expect(box.checked).toBe(true)
		expect(asked()).toEqual([true])
		rerender(row(false))
		rerender(row(true))
		expect(box.checked).toBe(true)
		// The server reconnects: for a moment its tools are gone.
		rerender(row(false))
		rerender(row(true))
		expect(box.checked).toBe(true)
		expect(asked()).toEqual([true])
	})

	it("can be taken back", () => {
		const { container } = render(row(true))
		fireEvent.click(container.querySelector('[data-tool="change"]') as HTMLElement)
		expect(asked()).toEqual([false])
	})
})
