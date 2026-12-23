import { homedir } from "node:os";
import { runForkFirstRunCopy, takeForkCopyMessage } from "@cline/shared/db";

/**
 * Arbor has its own folder, ~/.arbor. The first start copies what is in Cline's
 * there, before anything reads or writes it. When that fails the CLI ends here:
 * even its log would create the folder, and the copy would count as made.
 *
 * Not for a run with a folder of its own (`--config`, `--data-dir`, sandbox), nor
 * for one that only prints its help or version.
 */
export async function setUpArborFolder(args: readonly string[]): Promise<void> {
	const hasOwnFolder = args.some((arg) =>
		/^--(?:config|data-dir)(?:=|$)/.test(arg),
	);
	// Up to `--`: what follows is for another program.
	const end = args.indexOf("--");
	const onlyPrints = args
		.slice(0, end < 0 ? undefined : end)
		.some((arg) => ["--help", "-h", "--version", "-V"].includes(arg));
	if (hasOwnFolder || onlyPrints || process.env.CLINE_SANDBOX?.trim() === "1") {
		return;
	}
	try {
		// On stderr: stdout may be read by a program.
		await runForkFirstRunCopy({
			homeDir: homedir(),
			onStart: ({ from, to }) =>
				process.stderr.write(`First start: copying ${from} to ${to} ...\n`),
		});
		const message = await takeForkCopyMessage(homedir());
		if (message) process.stderr.write(`${message}\n`);
	} catch (error) {
		process.stderr.write(
			`${error instanceof Error ? error.message : String(error)}\nRun arbor again to try once more, or set CLINE_DIR to another folder to start without the copy.\n`,
		);
		process.exit(1);
	}
}
