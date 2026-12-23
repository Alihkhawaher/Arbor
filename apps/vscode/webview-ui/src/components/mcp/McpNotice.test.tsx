import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import McpNotice from "./McpNotice"

const actions = { useMcp: true }
vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({ autoApprovalSettings: { actions } }),
}))

describe("McpNotice", () => {
	beforeEach(() => {
		actions.useMcp = true
	})

	it("warns while MCP tools run without a question", () => {
		render(<McpNotice />)
		expect(screen.getByRole("note").textContent).toContain("AI can make mistakes")
	})

	it("says nothing while they ask", () => {
		actions.useMcp = false
		render(<McpNotice />)
		expect(screen.queryByRole("note")).toBeNull()
	})
})
