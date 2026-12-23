import { fetch } from "@/shared/net"
import { Logger } from "@/shared/services/Logger"

export interface OpenGraphData {
	title?: string
	description?: string
	image?: string
	url?: string
	siteName?: string
	type?: string
}

const USER_AGENT = "Mozilla/5.0 (compatible; VSCodeExtension/1.0; +https://github.com/Alihkhawaher/Arbor)"

/** A page's title and description are at its start; the rest of a long one is not waited for. */
const MAX_PAGE_BYTES = 1024 * 1024

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }

function unescapeHtml(text: string): string {
	return text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex, decimal, name) => {
		if (name) {
			return NAMED[name.toLowerCase()] ?? all
		}
		const code = hex ? Number.parseInt(hex, 16) : Number.parseInt(decimal, 10)
		return code <= 0x10ffff ? String.fromCodePoint(code) : all
	})
}

/** The page's `<meta>` values by their name or property, in small letters; the first of each. And its `<title>`. */
export function readPageMeta(html: string): Map<string, string> {
	const found = new Map<string, string>()
	const page = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
	for (const [, attributes] of page.matchAll(/<meta\b((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi)) {
		const values: Record<string, string> = {}
		for (const [, name, double, single, bare] of attributes.matchAll(
			/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g,
		)) {
			values[name.toLowerCase()] = unescapeHtml(double ?? single ?? bare).trim()
		}
		const name = (values.property || values.name)?.toLowerCase()
		if (name && values.content && !found.has(name)) {
			found.set(name, values.content)
		}
	}
	const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(page)?.[1]
	if (title) {
		found.set("title", unescapeHtml(title).replace(/\s+/g, " ").trim())
	}
	return found
}

async function readStart(response: Response): Promise<string> {
	const reader = response.body?.getReader()
	const parts: Uint8Array[] = []
	let size = 0
	while (reader && size < MAX_PAGE_BYTES) {
		const { done, value } = await reader.read()
		if (done) {
			break
		}
		parts.push(value)
		size += value.length
	}
	await reader?.cancel().catch(() => {})
	const bytes = Buffer.concat(parts)
	const charset =
		/charset\s*=\s*"?([\w-]+)/i.exec(response.headers.get("content-type") ?? "")?.[1] ??
		/<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i.exec(bytes.toString("latin1", 0, 4096))?.[1]
	try {
		return new TextDecoder(charset ?? "utf-8").decode(bytes)
	} catch {
		return bytes.toString("utf8")
	}
}

/**
 * Fetches Open Graph metadata from a URL
 * @param url The URL to fetch metadata from
 * @returns Promise resolving to OpenGraphData
 */
export async function fetchOpenGraphData(url: string): Promise<OpenGraphData> {
	try {
		const response = await fetch(url, {
			headers: { "user-agent": USER_AGENT, accept: "text/html" },
			redirect: "follow",
			signal: AbortSignal.timeout(5000),
		})
		if (!response.ok || !/html/i.test(response.headers.get("content-type") ?? "text/html")) {
			throw new Error(`no page there (${response.status})`)
		}
		const meta = readPageMeta(await readStart(response))
		const first = (...names: string[]) => names.map((name) => meta.get(name)).find(Boolean)

		let image = first("og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src")
		if (image) {
			try {
				image = new URL(image, response.url || url).href
			} catch (error) {
				Logger.error(`Error converting relative URL to absolute: ${image}`, error)
			}
		}

		const { hostname } = new URL(url)
		return {
			title: first("og:title", "twitter:title", "dc.title", "title") ?? hostname,
			description:
				first("og:description", "twitter:description", "dc.description", "description") ?? "No description available",
			image,
			url: first("og:url") ?? url,
			siteName: first("og:site_name") ?? hostname,
			type: first("og:type"),
		}
	} catch (_error) {
		// Return basic information based on the URL
		const name = URL.canParse(url) ? new URL(url).hostname : url
		return { title: name, description: url, url, ...(URL.canParse(url) ? { siteName: name } : {}) }
	}
}

/**
 * Checks if a URL is an image by making a HEAD request and checking the content type
 * @param url The URL to check
 * @returns Promise resolving to boolean indicating if the URL is an image
 */
export async function detectImageUrl(url: string): Promise<boolean> {
	try {
		const response = await fetch(url, {
			method: "HEAD",
			headers: { "User-Agent": USER_AGENT },
			signal: AbortSignal.timeout(3000),
		})
		if (!response.ok) {
			throw new Error(`status ${response.status}`)
		}
		return response.headers.get("content-type")?.startsWith("image/") ?? false
	} catch (_error) {
		// If we can't determine, fall back to checking the file extension
		return /\.(jpg|jpeg|png|gif|webp|bmp|svg|tiff|tif|avif)$/i.test(url)
	}
}
