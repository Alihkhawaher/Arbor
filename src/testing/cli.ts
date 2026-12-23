/** The command line with made-up sessions, to try it by hand: `bun testing/cli.ts`, with the same words after it as `arbor`. */

import { join } from "node:path";
import { main } from "../cli/main";
import { madeUpSession } from "./host";
import { madeUpProgram, type Played } from "./program";

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const turn: Played = async ({ think, text, tool, ask, note, stopped }) => {
	think("What is there?", 2400);
	await text("I look at the **files** first, then I run `npm test`. This sentence is long enough to take more than one row of the terminal, so that it can be seen how it breaks.\n\nمرحبا، هذا سطر بالعربية مع كلمة English في وسطه.\n\n", 15);
	const step = tool({ title: "npm test" });
	for (let at = 1; at <= 10 && !stopped.aborted; at++) {
		step.more(`test ${at} of 10\n`);
		await pause(120);
	}
	step.set({ state: stopped.aborted ? "stopped" : "done", took: 1200 });
	if (stopped.aborted) return note("Stopped.");
	const answer = await ask({
		tool: "edit", kind: "edit", title: "Edit src/main.ts", detail: "--- a/src/main.ts\n+++ b/src/main.ts\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n b();", detailKind: "diff",
		ask: { type: "approval", why: ["Changes a file"], again: "for files in this project" },
	});
	await text(answer.type === "approval" && answer.yes ? "```ts\nconst a = 2;\n```\n1. It is **changed**.\n2. All tests pass." : "Then it stays as it was.", 15);
};

const program = madeUpProgram(Array.from({ length: 50 }, () => turn));
program.list.push(madeUpSession({ id: "earlier", title: "An earlier one", folder: process.cwd(), state: "idle", updated: Date.now() - 5_000_000 }));
const stopper = new AbortController();
process.on("SIGINT", () => stopper.abort());
const code = await main(process.argv.slice(2), async () => ({ program, close: async () => {} }), {
	input: process.stdin, output: process.stdout, errors: process.stderr, env: process.env, signal: stopper.signal, files: join(import.meta.dirname, "../dist"),
});
process.exit(code);
