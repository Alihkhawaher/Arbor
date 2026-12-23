/** Which shell runs a command, and how the command reaches it: as UTF-8 through its input, so no code page and no limit touches it. */

import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { onWindows } from "./files";
import { programAt } from "./git";
import type { Shell } from "./reading";

export interface ShellProgram {
	kind: Extract<Shell, "powershell" | "bash">;
	name: string; // As the model reads it.
	path: string;
	args: string[];
	env: Record<string, string>;
	hints: string; // What goes wrong in it most often.
}

/**
 * Reads the command from its input and runs it as one script block. There is no double quote in it, so it passes through a
 * Windows command line as it is. `ErrorAction` is set for cmdlets only: with `$ErrorActionPreference`, 5.1 would also stop at the
 * first line a program writes to its error output. `$?` tells how the last statement went only inside the same block.
 */
const POWERSHELL = `$u = [Text.UTF8Encoding]::new($false);
[Console]::InputEncoding = $u; [Console]::OutputEncoding = $u; $OutputEncoding = $u; $ProgressPreference = 'SilentlyContinue';
$PSDefaultParameterValues['*:ErrorAction'] = { if ($ErrorActionPreference -eq 'Continue') { 'Stop' } else { $ErrorActionPreference } };
$text = [IO.StreamReader]::new([Console]::OpenStandardInput(), $u).ReadToEnd();
try { $run = [scriptblock]::Create($text + [char]10 + '; if (!$?) { exit $LASTEXITCODE }') }
catch { [Console]::Error.WriteLine($_.Exception.InnerException.Message); exit 1 }
try { & $run } catch { [Console]::Error.WriteLine([string]$_);
if ($_.CategoryInfo.Activity -ne 'Write-Error') { [Console]::Error.WriteLine($_.InvocationInfo.PositionMessage) } exit 1 }`.replaceAll("\n", " ");
/** Git Bash says its own number first, by which it knows what it started: Windows doesn't. */
const BASH = `IFS= read -r -d '' c; exec </dev/null; ${onWindows ? "echo $$; chcp.com 65001 >/dev/null 2>&1; " : ""}eval "$c"`;

const powershell = (path: string | null, name: string, hints: string): ShellProgram | null =>
	path === null ? null : { kind: "powershell", name, path,
		args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", POWERSHELL], env: {}, hints };

const QUOTES = "The escape character is the backtick, a backslash escapes nothing, and paths go in single quotes.";
function powershell7(): ShellProgram | null {
	const usual = join(process.env.ProgramFiles ?? "C:\\Program Files", "PowerShell", "7", "pwsh.exe");
	const path = programAt("pwsh") ?? (onWindows && existsSync(usual) ? usual : null);
	return powershell(path, "PowerShell 7", `Write PowerShell, not bash. ${QUOTES}`);
}

function windowsPowershell(): ShellProgram | null {
	const path = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
	return powershell(onWindows ? path : null, "Windows PowerShell 5.1",
		`Write PowerShell, not bash. It has no \`&&\` and no \`||\`: join with \`;\`. ${QUOTES}`);
}

/** The one that comes with Git: never that of WSL, which sees other paths. */
function gitBash(): ShellProgram | null {
	const git = programAt("git");
	const tops = [...(git ? [dirname(dirname(git)), dirname(dirname(dirname(git)))] : []),
		join(process.env.ProgramFiles ?? "C:\\Program Files", "Git")];
	const top = onWindows ? tops.find((top) => existsSync(join(top, "usr", "bin", "bash.exe"))) : undefined;
	if (!top) return null;
	const system = existsSync(join(top, "mingw64")) ? "mingw64" : "clangarm64";
	const path = [join(top, system, "bin"), join(top, "usr", "bin"), process.env.PATH ?? ""].join(delimiter);
	return {
		kind: "bash", name: "Git Bash on Windows", path: join(top, "usr", "bin", "bash.exe"),
			args: ["--noprofile", "--norc", "-c", BASH],
		env: { PATH: path, MSYSTEM: system.toUpperCase(), LC_ALL: "C.UTF-8" },
		hints: "Paths are written `/c/work/a.txt` or 'C:/work/a.txt'. For a Windows program's option with a slash write two: `cmd //c dir`.",
	};
}

function ownBash(): ShellProgram | null {
	const path = onWindows ? null : (programAt("bash") ?? "/bin/sh");
	return path === null ? null : { kind: "bash", name: path.endsWith("bash") ? "bash" : "sh", path,
		args: ["-c", path.endsWith("bash") ? BASH : 'c=$(cat); exec </dev/null; eval "$c"'], env: {}, hints: "" };
}

/** Which one a setting means: the first that is there. */
const ORDER: Record<string, (() => ShellProgram | null)[]> = {
	auto: [ownBash, powershell7, windowsPowershell],
	powershell: [powershell7, windowsPowershell, ownBash],
	bash: [ownBash, gitBash, powershell7, windowsPowershell],
};

export function shellFor(setting: string): ShellProgram {
	for (const find of ORDER[setting] ?? ORDER.auto) {
		const shell = find();
		if (shell) return shell;
	}
	throw new Error("There is no shell on this computer that Arbor knows.");
}
