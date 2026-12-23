import { homedir } from "node:os";
import { join } from "node:path";
import {
	describeForkFirstRunCopy,
	runForkFirstRunCopy,
} from "@cline/shared/db";
import { ARBOR_HOME_DIRECTORY_NAME } from "@cline/shared/storage";

/**
 * Arbor has its own folder, ~/.arbor. The first start copies what is in Cline's
 * there, before anything reads or writes it. When that fails the CLI ends here:
 * even its log would create the folder, and the copy would count as made.
 *
 * Not for a run with a folder of its own (`--config`, `--data-dir`, sandbox).
 */
export async function setUpArborFolder(args: readonly string[]): Promise<void> {
	const hasOwnFolder = args.some((arg) =>
		/^--(?:config|data-dir)(?:=|$)/.test(arg),
	);
	if (hasOwnFolder || process.env.CLINE_SANDBOX?.trim() === "1") {
		return;
	}
	try {
		// On stderr: stdout may be read by a program.
		const result = await runForkFirstRunCopy({
			homeDir: homedir(),
			onStart: ({ from, to }) =>
				process.stderr.write(`First start: copying ${from} to ${to} ...\n`),
		});
		if (result.status === "copied") {
			process.stderr.write(`${describeForkFirstRunCopy(result)}\n`);
		}
	} catch (error) {
		process.stderr.write(
			`${error instanceof Error ? error.message : String(error)}\nRun arbor again to try once more, or create the folder ${join(homedir(), ARBOR_HOME_DIRECTORY_NAME, "data")} to start without the copy.\n`,
		);
		process.exit(1);
	}
}
