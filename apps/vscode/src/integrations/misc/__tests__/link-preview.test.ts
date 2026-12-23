import { describe, expect, it } from "bun:test"
import { mockFetchForTesting } from "@/shared/net"
import { detectImageUrl, fetchOpenGraphData } from "../link-preview"

const page =
	(html: string, type = "text/html; charset=utf-8") =>
	async () =>
		new Response(html, { headers: { "content-type": type } })

describe("fetchOpenGraphData", () => {
	it("reads the page's own description of itself", async () => {
		const html = `<!-- <meta property="og:title" content="old"> --><head><title>Tab</title>
			<meta content='Tom &amp; "Jerry" &#8211; &gt; all' property="og:title"><META NAME=description CONTENT="About">
			<meta property="og:image" content="/a.png"><meta property="og:site_name" content="Site"></head>`
		const data = await mockFetchForTesting(page(html), () => fetchOpenGraphData("https://example.com:8443/x/y"))
		expect(data).toEqual({
			title: 'Tom & "Jerry" – > all',
			description: "About",
			image: "https://example.com:8443/a.png",
			url: "https://example.com:8443/x/y",
			siteName: "Site",
			type: undefined,
		})
	})

	it("takes the title when there is nothing else, and the address when there is no page", async () => {
		const plain = await mockFetchForTesting(page("<title>\n Only\n this </title>"), () =>
			fetchOpenGraphData("https://a.example/"),
		)
		expect(plain).toMatchObject({ title: "Only this", description: "No description available", siteName: "a.example" })

		const missing = await mockFetchForTesting(
			async () => new Response("", { status: 404 }),
			() => fetchOpenGraphData("https://a.example/"),
		)
		expect(missing).toEqual({
			title: "a.example",
			description: "https://a.example/",
			url: "https://a.example/",
			siteName: "a.example",
		})
	})
})

describe("detectImageUrl", () => {
	it("goes by what the server says, then by the name", async () => {
		expect(await mockFetchForTesting(page("", "image/webp"), () => detectImageUrl("https://a.example/x"))).toBe(true)
		expect(await mockFetchForTesting(page(""), () => detectImageUrl("https://a.example/x.png"))).toBe(false)
		const refused = async () => new Response("", { status: 405 })
		expect(await mockFetchForTesting(refused, () => detectImageUrl("https://a.example/x.png"))).toBe(true)
	})
})
