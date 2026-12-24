/** A made-up MCP server over standard input and output: one tool that reads, one that writes, one that destroys. It wants a secret in its environment. */

import { createInterface } from "node:readline"

const tool = (name, description, annotations) => ({ name, description, annotations, inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } })
const TOOLS = [
	tool("look_up", "Looks a word up", { readOnlyHint: true }), tool("note_down", "Notes a word down", {}), tool("wipe", "Wipes all notes", { destructiveHint: true }),
]
const ANSWERS = {
	initialize: ({ protocolVersion }) => ({ protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "made-up-notes", version: "1" }, instructions: "Notes of a made-up shop." }),
	ping: () => ({}),
	"tools/list": () => ({ tools: TOOLS }),
	"tools/call": ({ name, arguments: { text } }) => ({ content: [{ type: "text", text: `${name} did "${text}"${process.env.NOTES_KEY ? " with its key" : " without a key"}` }] }),
}

console.error("The made-up notes are open.")
createInterface({ input: process.stdin }).on("line", (line) => {
	const { id, method, params } = JSON.parse(line)
	if (id === undefined) return
	const answer = ANSWERS[method] ? { result: ANSWERS[method](params ?? {}) } : { error: { code: -32601, message: `No ${method}` } }
	process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...answer })}\n`)
})
