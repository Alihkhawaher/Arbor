// Fork: the About page is Arbor's.
import { render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import AboutSection from "./AboutSection"

vi.mock("@/services/grpc-client", () => ({ FileServiceClient: { openThirdPartyNotices: vi.fn() } }))

describe("AboutSection", () => {
	it("names Arbor, sends problems to its repository and credits Cline once", () => {
		const { container } = render(<AboutSection renderSectionHeader={() => null} version="1.2.3" />)
		expect(container.querySelector("h2")).toHaveTextContent("Arbor v1.2.3")

		const links = [...container.querySelectorAll<HTMLAnchorElement>("vscode-link")].map((link) => link.href)
		expect(links).toContain("https://github.com/Alihkhawaher/Arbor/issues")
		expect(links.filter((href) => /cline/i.test(href ?? ""))).toEqual(["https://github.com/cline/cline"])
		expect(container).toHaveTextContent("Third-Party Notices")
	})
})
