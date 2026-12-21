// Fork: a media tool's row shows what it made, read through the extension, with a link that opens each file.
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ForkMediaRow } from "./ForkMediaRow"

const mocks = vi.hoisted(() => ({ readMediaFile: vi.fn(), openFile: vi.fn() }))

vi.mock("@/services/grpc-client", () => ({
	FileServiceClient: { readMediaFile: mocks.readMediaFile, openFile: mocks.openFile },
}))

const PNG = "data:image/png;base64,iVBORw0KGgo="

describe("ForkMediaRow", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		mocks.openFile.mockResolvedValue({})
		URL.createObjectURL = vi.fn(() => "blob:made-up")
		URL.revokeObjectURL = vi.fn()
	})

	it("asks before, then shows the picture made, with a link that opens it", async () => {
		mocks.readMediaFile.mockResolvedValue({ value: PNG })
		const { rerender } = render(
			<ForkMediaRow headerClassName="" isAsk tool={{ tool: "forkMedia", mediaTool: "generate_image", content: "a cat" }} />,
		)
		expect(screen.getByText("Cline wants to make a picture:")).toBeTruthy()
		expect(screen.getByText("a cat")).toBeTruthy()
		rerender(
			<ForkMediaRow
				headerClassName=""
				isAsk={false}
				tool={{
					tool: "forkMedia",
					mediaTool: "generate_image",
					content: "a cat",
					mediaFiles: [{ path: "/w/media/cat.png", mediaType: "image/png", size: "70 B" }],
				}}
			/>,
		)
		expect(screen.getByText("Cline made a picture:")).toBeTruthy()
		const picture = (await screen.findByRole("img")) as HTMLImageElement
		expect(picture.getAttribute("src")).toBe("blob:made-up")
		expect(mocks.readMediaFile).toHaveBeenCalledWith({ value: "/w/media/cat.png" })
		fireEvent.click(screen.getByText("cat.png (70 B)"))
		expect(mocks.openFile).toHaveBeenCalledWith({ value: "/w/media/cat.png" })
	})

	it("plays sound and video", async () => {
		mocks.readMediaFile.mockResolvedValue({ value: "data:audio/wav;base64,UklGRg==" })
		const { container } = render(
			<ForkMediaRow
				headerClassName=""
				isAsk={false}
				tool={{
					tool: "forkMedia",
					mediaTool: "generate_speech",
					content: "hello",
					mediaFiles: [
						{ path: "/w/hello.wav", mediaType: "audio/wav" },
						{ path: "/w/waves.mp4", mediaType: "video/mp4" },
					],
				}}
			/>,
		)
		await waitFor(() => expect(container.querySelector("audio")?.getAttribute("src")).toBe("blob:made-up"))
		expect(container.querySelector("video[controls]")).toBeTruthy()
	})

	it("offers only the link for a file too large to show, and says when it is gone", async () => {
		mocks.readMediaFile.mockResolvedValueOnce({ value: "" }).mockRejectedValueOnce(new Error("gone"))
		render(
			<ForkMediaRow
				headerClassName=""
				isAsk={false}
				tool={{
					tool: "forkMedia",
					mediaTool: "generate_video",
					content: "waves",
					mediaFiles: [
						{ path: "/w/big.mp4", mediaType: "video/mp4" },
						{ path: "/w/gone.mp4", mediaType: "video/mp4" },
					],
				}}
			/>,
		)
		expect(await screen.findByText("Too large to show here.")).toBeTruthy()
		expect(await screen.findByText("The file isn't there any more.")).toBeTruthy()
		expect(screen.getByText("big.mp4")).toBeTruthy()
	})

	it("shows a transcript", () => {
		render(
			<ForkMediaRow
				headerClassName=""
				isAsk={false}
				tool={{
					tool: "forkMedia",
					mediaTool: "transcribe_audio",
					path: "talk.wav",
					content: "",
					transcript: "Transcript of talk.wav:\nmade-up words",
				}}
			/>,
		)
		expect(screen.getByText("Cline transcribed:")).toBeTruthy()
		expect(screen.getByText("made-up words")).toBeTruthy()
	})
})
