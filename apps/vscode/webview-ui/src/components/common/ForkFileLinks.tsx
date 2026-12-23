// Fork: every file the chat's text names opens with a click. Cline linked only a plain relative path in `code`; here
// also full Windows paths, backslashes, spaces, line numbers (file.ts:12), names outside `code`, and Markdown links
// to a file. A name becomes a link once the extension says the file exists.
import { StringRequest } from "@shared/proto/cline/common"
import { SquareArrowOutUpRightIcon } from "lucide-react"
import { type ComponentProps, type ReactNode, useEffect, useState } from "react"
import { ForkMediaFile } from "@/components/chat/ForkMediaRow"
import { Button } from "@/components/ui/button"
import { FileServiceClient } from "@/services/grpc-client"

const MAX_PATH = 400
/** How long an answer about a file is used again: the same text is drawn many times while it streams in. */
const KEEP_MS = 10_000
/** A name that is still being written isn't looked up. */
const SETTLE_MS = 150

const LINE = /(?::\d+(?:[-:]\d+)?|#L\d+(?:-L?\d+)?)$/
const SCHEME = /^[a-z][a-z\d+.-]+:/i
const EXTENSION = /\.[a-z]\w{0,9}$/i
const PLAIN_NAME = /^(?:[a-z]:[\\/]|~[\\/])?[\p{L}\p{N}_.@+\-()[\]\\/$]+$/iu

/** Not a file on this computer: a network path is never looked up by itself, as that signs in to the other side. */
const isElsewhere = (text: string) => SCHEME.test(text) || /^[\\/]{2}/.test(text)

/** Whether `code` may be a file's path. Spaces are fine here. */
export function mayBeFilePath(text: string): boolean {
	if (!text || text.length > MAX_PATH || text !== text.trim() || /[<>|?*"\r\n\t]/.test(text) || isElsewhere(text)) {
		return false
	}
	const file = text.replace(LINE, "")
	return !/[\\/:]$/.test(file) && (/^[\w\-.]+$/.test(file) || /[\\/]/.test(file) || EXTENSION.test(file))
}

/** Whether a word of plain text may be a file's path: it needs an extension. */
function mayBePlainPath(word: string): boolean {
	const file = word.replace(LINE, "")
	return mayBeFilePath(word) && EXTENSION.test(file) && PLAIN_NAME.test(file)
}

/** The file a Markdown link goes to, unless it goes to a web page. */
export function fileOfLink(url: string): string | undefined {
	let target = url
	try {
		target = decodeURIComponent(url)
	} catch {
		// A lone % is part of the name.
	}
	target = target.replace(/^file:\/\/\/(?=[a-z]:)/i, "").replace(/^file:\/\/(?=\/)/i, "")
	return !target.startsWith("#") && mayBeFilePath(target) ? target : undefined
}

interface MarkdownNode {
	type: string
	value?: string
	url?: string
	alt?: string
	position?: { start?: { offset?: number }; end?: { offset?: number } }
	children?: MarkdownNode[]
	data?: { hName?: string; hProperties?: Record<string, string> }
}

const fileNode = (path: string, children: MarkdownNode[]): MarkdownNode => ({
	type: "forkFile",
	children,
	data: { hName: "span", hProperties: { "data-file": path } },
})

const MEDIA_KINDS: Record<string, string> = {
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	mp3: "audio",
	wav: "audio",
	ogg: "audio",
	opus: "audio",
	aac: "audio",
	flac: "audio",
	m4a: "audio",
	mp4: "video",
	webm: "video",
	mov: "video",
}
const MEDIA_EXTENSIONS = Object.keys(MEDIA_KINDS).join("|")
const SPACED_MEDIA = new RegExp(`(!\\[[^\\]\\n]*\\]\\()([^<>()"\\n]* [^<>()"\\n]*\\.(?:${MEDIA_EXTENSIONS}))\\)`, "gi")

/** The type of a picture, sound or video the chat can show, by its extension. */
export function mediaTypeOf(path: string): string | undefined {
	const extension = path.match(/\.(\w+)$/)?.[1].toLowerCase() ?? ""
	return MEDIA_KINDS[extension] && `${MEDIA_KINDS[extension]}/${extension}`
}

/** `code`, and a fenced block, also one that is still being written. */
const CODE = /((?<!`)(`{3,})(?!`)[\s\S]*?(?:(?<!`)\2(?!`)|$)|(?<!`)(`{1,2})(?!`)[\s\S]*?(?<!`)\3(?!`)|~~~[\s\S]*?(?:~~~|$))/g

/** Markdown ends an address at a space: ![x](C:\\my folder\\x.png) needs <> around it. Code stays as written. */
export function wrapSpacedMedia(markdown: string): string {
	if (!markdown.includes("](")) {
		return markdown
	}
	let from = 0
	let out = ""
	const wrap = (text: string) => text.replace(SPACED_MEDIA, "$1<$2>)")
	for (const code of markdown.matchAll(CODE)) {
		out += wrap(markdown.slice(from, code.index)) + code[0]
		from = code.index + code[0].length
	}
	return out + wrap(markdown.slice(from))
}

/** An image's address as written: Markdown takes the \\ out of C:\\work\\.out\\x.png, as it stands before punctuation. */
function writtenUrl(node: MarkdownNode, source: string): string {
	const { start, end } = node.position ?? {}
	const written = source
		.slice(start?.offset ?? 0, end?.offset ?? 0)
		.match(/\]\((?:<([^>]*)>|(\S*?))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)$/)
	const url = written?.[1] ?? written?.[2]
	return url?.includes("\\") ? url : (node.url ?? "")
}

/** ![x](file): a picture, sound or video on this computer is shown; another file is a link. Web pictures stay. */
function imageNode(node: MarkdownNode, source: string): MarkdownNode {
	const path = fileOfLink(writtenUrl(node, source))
	if (!path) {
		return node
	}
	return mediaTypeOf(path)
		? { type: "forkMedia", children: [], data: { hName: "span", hProperties: { "data-media": path } } }
		: fileNode(path, [{ type: "text", value: node.alt || path }])
}

/** Splits plain text into text and the words that may be files. */
function splitText(value: string): MarkdownNode[] {
	const parts: MarkdownNode[] = []
	let from = 0
	for (const match of value.matchAll(/\S+/g)) {
		const word = match[0]
		if (word.length > MAX_PATH || !word.includes(".")) {
			continue
		}
		const lead = word.match(/^[([{"'“‘«]*/)?.[0].length ?? 0
		const path = word.slice(lead).replace(/[.,;:!?)\]}"'”’»…]+$/, "")
		if (!mayBePlainPath(path)) {
			continue
		}
		const at = (match.index ?? 0) + lead
		if (at > from) {
			parts.push({ type: "text", value: value.slice(from, at) })
		}
		parts.push(fileNode(path, [{ type: "text", value: path }]))
		from = at + path.length
	}
	if (parts.length === 0) {
		return []
	}
	if (from < value.length) {
		parts.push({ type: "text", value: value.slice(from) })
	}
	return parts
}

/** Remark plugin: marks what may be a file. */
export const remarkFileLinks = () => {
	const mark = (parent: MarkdownNode, source: string) => {
		parent.children = parent.children?.flatMap((node) => {
			if (node.type === "link") {
				const path = fileOfLink(node.url ?? "")
				return path ? [fileNode(path, node.children ?? [])] : [node]
			}
			if (node.type === "image") {
				return [imageNode(node, source)]
			}
			if (node.type === "linkReference") {
				return [node]
			}
			if (node.type === "inlineCode" && mayBeFilePath(node.value ?? "")) {
				node.data = { ...node.data, hProperties: { ...node.data?.hProperties, "data-potential-file-path": "true" } }
				return [node]
			}
			if (node.type === "text") {
				const parts = splitText(node.value ?? "")
				return parts.length > 0 ? parts : [node]
			}
			mark(node, source)
			return [node]
		})
	}
	return (tree: unknown, file?: unknown) => mark(tree as MarkdownNode, String(file ?? ""))
}

const known = new Map<string, { at: number; exists: Promise<boolean> }>()

function fileExists(path: string): Promise<boolean> {
	const now = Date.now()
	const last = known.get(path)
	if (last && now - last.at < KEEP_MS) {
		return last.exists
	}
	if (known.size > 500) {
		known.clear()
	}
	const exists = FileServiceClient.ifFileExistsRelativePath(StringRequest.create({ value: path })).then(
		(answer) => answer.value,
		(error) => {
			console.debug(`Failed to check file existence for ${path}:`, error)
			return false
		},
	)
	known.set(path, { at: now, exists })
	return exists
}

function useIsFile(path: string | undefined): boolean {
	const [found, setFound] = useState<string>()
	useEffect(() => {
		if (!path) {
			return
		}
		let cancelled = false
		const timer = setTimeout(async () => {
			const exists = await fileExists(path)
			if (!cancelled) {
				setFound(exists ? path : undefined)
			}
		}, SETTLE_MS)
		return () => {
			cancelled = true
			clearTimeout(timer)
		}
	}, [path])
	return !!path && found === path
}

const open = (path: string) => {
	FileServiceClient.openFileRelativePath(StringRequest.create({ value: path })).catch((error) =>
		console.error("Failed to open file:", error),
	)
}

/** `code`: shown at once, and as a link when it names a file. */
export const InlineCodeWithFileCheck = (props: ComponentProps<"code"> & { [key: string]: any }) => {
	const text = typeof props.children === "string" ? props.children : String(props.children || "")
	const isFile = useIsFile(props["data-potential-file-path"] === "true" ? text : undefined)
	if (!isFile) {
		return <code {...props} />
	}
	return (
		<Button
			className="p-0 ml-0.5 leading-none align-middle transition-opacity text-preformat gap-0.5 inline text-left whitespace-normal break-all"
			onClick={() => open(text)}
			size="icon"
			title={`Open ${text} in editor`}
			type="button"
			variant="icon">
			<code {...props} />
			<SquareArrowOutUpRightIcon className="inline align-middle ml-0.5" />
		</Button>
	)
}

const FileName = ({ path, children }: { path: string; children?: ReactNode }) => {
	if (!useIsFile(path)) {
		return <>{children}</>
	}
	return (
		<span
			className="text-link cursor-pointer hover:underline"
			onClick={() => open(path)}
			onKeyDown={(event) => event.key === "Enter" && open(path)}
			role="link"
			tabIndex={0}
			title={`Open ${path} in editor`}>
			{children}
		</span>
	)
}

/** A span of the Markdown: a name that may be a file, or any other. */
const FileSpan = ({ node: _node, ...props }: ComponentProps<"span"> & { [key: string]: any }) => {
	const path = props["data-file"]
	return typeof path === "string" ? <FileName path={path}>{props.children}</FileName> : <span {...props} />
}

/** A span the remark plugin marked: a picture, sound or video to show, or a file to link. */
export const SpanWithFileCheck = (props: ComponentProps<"span"> & { [key: string]: any }) => {
	const media = props["data-media"]
	const mediaType = typeof media === "string" ? mediaTypeOf(media) : undefined
	return mediaType ? <ForkMediaFile file={{ path: media, mediaType, size: "" }} /> : <FileSpan {...props} />
}
