// Fork: a long made-up chat, for the speed bench and tests of long chats. Nothing here is real data.
import type { ClineMessage } from "./ExtensionMessage"

const WORDS = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau".split(" ")

function words(count: number, seed: number): string {
	const out: string[] = []
	for (let i = 0; i < count; i++) {
		out.push(WORDS[(i * 7 + seed) % WORDS.length])
	}
	return out.join(" ")
}

function lines(count: number, width: number, seed: number): string {
	const out: string[] = []
	for (let i = 0; i < count; i++) {
		out.push(`${String(i + 1).padStart(4, " ")}  ${words(Math.ceil(width / 6), seed + i)}`.slice(0, width))
	}
	return out.join("\n")
}

function markdown(seed: number): string {
	return [
		`## Step ${seed}`,
		"",
		words(80, seed),
		"",
		`- **${words(3, seed + 1)}**: ${words(20, seed + 2)}`,
		`- \`src/made-up/file${seed % 40}.ts\`: ${words(18, seed + 3)}`,
		"",
		"```ts",
		...Array.from({ length: 18 }, (_, i) => `const value${i} = compute("${words(3, seed + i)}", ${i}) // ${words(4, i)}`),
		"```",
		"",
		words(60, seed + 4),
	].join("\n")
}

function diff(seed: number): string {
	const out: string[] = []
	for (let i = 0; i < 6; i++) {
		out.push("------- SEARCH", lines(6, 70, seed + i), "=======", lines(7, 70, seed + i + 1), "+++++++ REPLACE")
	}
	return out.join("\n")
}

/**
 * Builds a chat of about `steps * 8` messages: a request, thinking, an answer in Markdown, a file read, an edit
 * with its diff, a command with its output and a checkpoint per step. `epoch` and `seq` are stamped as the
 * extension does.
 */
export function makeLongChat(steps: number, options: { epoch?: number; firstTs?: number } = {}): ClineMessage[] {
	const epoch = options.epoch ?? 1
	let ts = options.firstTs ?? 1_000
	let seq = 0
	const messages: ClineMessage[] = []
	const push = (message: Omit<ClineMessage, "ts" | "seq" | "epoch">) => {
		messages.push({ ...message, ts: ts++, seq: ++seq, epoch } as ClineMessage)
	}
	push({ type: "say", say: "task", text: `Made-up task: ${words(40, 0)}` })
	for (let step = 0; step < steps; step++) {
		push({
			type: "say",
			say: "api_req_started",
			text: JSON.stringify({
				request: words(30, step),
				tokensIn: 1000 + step,
				tokensOut: 300,
				cacheReads: 900,
				cost: 0.01,
			}),
		})
		push({ type: "say", say: "reasoning", text: words(90, step + 5), partial: false })
		push({ type: "say", say: "text", text: markdown(step), partial: false })
		push({
			type: "say",
			say: "tool",
			text: JSON.stringify({ tool: "readFile", path: `src/made-up/file${step % 40}.ts`, content: lines(120, 80, step) }),
		})
		push({
			type: "say",
			say: "tool",
			text: JSON.stringify({ tool: "editedExistingFile", path: `src/made-up/file${step % 40}.ts`, content: diff(step) }),
		})
		push({ type: "ask", ask: "command", text: `npm run made-up-check -- --step ${step}`, commandCompleted: true })
		push({ type: "ask", ask: "command_output", text: lines(60, 90, step + 9) })
		push({ type: "say", say: "checkpoint_created", lastCheckpointHash: `hash${step}` })
	}
	return messages
}
