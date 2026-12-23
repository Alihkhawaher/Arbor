import {
	closeSync,
	existsSync,
	fstatSync,
	mkdirSync,
	openSync,
	statSync,
	truncateSync,
	writeSync,
} from "node:fs";
import { dirname } from "node:path";
import type { BasicLogger, RuntimeLoggerConfig } from "@cline/core";
import { registerDisposable } from "@cline/shared";
import { getCliBuildInfo } from "../utils/common";
import { resolveCliLogPath } from "./log-path";

// Arbor: a log line is one JSON object, written at once: { level, time, name, ...fields, msg }. The levels' numbers are
// those the package pino gave them, so its readers still work.
const LOG_LEVELS = {
	trace: 10,
	debug: 20,
	info: 30,
	warn: 40,
	error: 50,
	fatal: 60,
	silent: Number.POSITIVE_INFINITY,
} as const;
type LogLevel = keyof typeof LOG_LEVELS;

/** Where log lines go: the log file, or the error output when it can't be written. */
interface LogOutput {
	write(line: string): void;
	close(): void;
}

const outputs = new Map<string, LogOutput>();
const cleanupTimersByDestination = new Map<string, NodeJS.Timeout>();
const LOG_CLEANUP_INTERVAL_MS = 2 * 24 * 60 * 60 * 1000;

export interface CliLoggerAdapter {
	readonly core: BasicLogger;
	readonly runtimeConfig: RuntimeLoggerConfig;
	child(bindings: Record<string, unknown>): CliLoggerAdapter;
}

interface CreateCliLoggerAdapterInput {
	runtime: "cli" | "rpc-runtime";
	component?: string;
	runtimeConfig?: RuntimeLoggerConfig;
}

function normalizeLogLevel(value: string | undefined): LogLevel {
	const candidate = value?.trim().toLowerCase() ?? "";
	return Object.hasOwn(LOG_LEVELS, candidate)
		? (candidate as LogLevel)
		: "info";
}

function normalizeRuntimeConfig(input: {
	runtime: "cli" | "rpc-runtime";
	runtimeConfig?: RuntimeLoggerConfig;
}): Required<RuntimeLoggerConfig> {
	const base = input.runtimeConfig;
	const enabledEnv = process.env.CLINE_LOG_ENABLED?.trim();
	const enabled =
		base?.enabled ??
		!(enabledEnv === "0" || enabledEnv?.toLowerCase() === "false");
	const level = normalizeLogLevel(base?.level ?? process.env.CLINE_LOG_LEVEL);
	const destination = base?.destination?.trim() || resolveCliLogPath();
	const name =
		base?.name?.trim() ||
		process.env.CLINE_LOG_NAME?.trim() ||
		`${getCliBuildInfo().name}.${input.runtime}`;
	const bindings = base?.bindings ?? {};

	return {
		enabled,
		level,
		destination,
		name,
		bindings,
	};
}

function getOrCreateOutput(destination: string): LogOutput {
	const cached = outputs.get(destination);
	if (cached) {
		return cached;
	}
	if (outputs.size === 0) {
		registerDisposable(shutdownCliLoggerAdapters);
	}
	const output = openLogFile(destination) ?? {
		write: (line) => {
			process.stderr.write(line);
		},
		close: () => {},
	};
	outputs.set(destination, output);
	return output;
}

function openLogFile(destination: string): LogOutput | undefined {
	try {
		mkdirSync(dirname(destination), { recursive: true });
		const file = openSync(destination, "a");
		// Windows opens a folder too.
		if (fstatSync(file).isDirectory()) {
			closeSync(file);
			return undefined;
		}
		cleanupStaleLogFile(destination);
		startLogCleanupTimer(destination);
		return {
			write: (line) => {
				try {
					writeSync(file, line);
				} catch {
					// A full disk must not stop the program that logs.
				}
			},
			close: () => closeSync(file),
		};
	} catch {
		return undefined;
	}
}

function cleanupStaleLogFile(destination: string): void {
	if (!existsSync(destination)) {
		return;
	}
	try {
		const stats = statSync(destination);
		const ageMs = Date.now() - stats.mtimeMs;
		if (ageMs >= LOG_CLEANUP_INTERVAL_MS) {
			truncateSync(destination, 0);
		}
	} catch {
		// no-op: cleanup is best-effort.
	}
}

function startLogCleanupTimer(destination: string): void {
	if (cleanupTimersByDestination.has(destination)) {
		return;
	}
	const timer = setInterval(() => {
		try {
			truncateSync(destination, 0);
		} catch {
			// no-op: cleanup is best-effort.
		}
	}, LOG_CLEANUP_INTERVAL_MS);
	timer.unref();
	cleanupTimersByDestination.set(destination, timer);
}

function stopLogCleanupTimers(): void {
	for (const timer of cleanupTimersByDestination.values()) {
		clearInterval(timer);
	}
	cleanupTimersByDestination.clear();
}

function describeError(error: unknown): unknown {
	if (!(error instanceof Error)) {
		return error;
	}
	return {
		...error,
		type: error.name,
		message: error.message,
		stack: error.stack,
		...(error.cause === undefined ? {} : { cause: describeError(error.cause) }),
	};
}

function toLogLine(
	level: LogLevel,
	name: string,
	message: string,
	{ error, ...fields }: Record<string, unknown>,
): string {
	const line = {
		level: LOG_LEVELS[level],
		time: new Date().toISOString(),
		name,
		...fields,
		...(error === undefined ? {} : { err: describeError(error) }),
		msg: message,
	};
	try {
		return `${JSON.stringify(line)}\n`;
	} catch {
		// Something in it points back to itself, or JSON has no form for it.
		const { level, time, name, msg } = line;
		return `${JSON.stringify({ level, time, name, msg })}\n`;
	}
}

function createAdapter(
	runtimeConfig: Required<RuntimeLoggerConfig>,
	bindings: Record<string, unknown>,
): CliLoggerAdapter {
	const { enabled, destination, name } = runtimeConfig;
	const lowest = LOG_LEVELS[normalizeLogLevel(runtimeConfig.level)];
	const log = (
		level: LogLevel,
		message: string,
		fields: Record<string, unknown> = {},
	) => {
		if (enabled && LOG_LEVELS[level] >= lowest) {
			getOrCreateOutput(destination).write(
				toLogLine(level, name, message, { ...bindings, ...fields }),
			);
		}
	};
	return {
		core: {
			debug: (message, metadata) => log("debug", message, metadata),
			log: (message, { severity, ...fields } = {}) =>
				log(
					severity === "warn" || severity === "error" ? severity : "info",
					message,
					fields,
				),
			error: (message, metadata) => log("error", message, metadata),
		},
		runtimeConfig,
		child: (more) => createAdapter(runtimeConfig, { ...bindings, ...more }),
	};
}

export function createCliLoggerAdapter(
	input: CreateCliLoggerAdapterInput,
): CliLoggerAdapter {
	const runtimeConfig = normalizeRuntimeConfig({
		runtime: input.runtime,
		runtimeConfig: input.runtimeConfig,
	});
	if (runtimeConfig.enabled) {
		getOrCreateOutput(runtimeConfig.destination);
	}
	return createAdapter(runtimeConfig, {
		...runtimeConfig.bindings,
		...(input.component ? { component: input.component } : {}),
	});
}

export function shutdownCliLoggerAdapters(): void {
	for (const output of outputs.values()) {
		try {
			output.close();
		} catch {
			// no-op: shutdown close is best-effort.
		}
	}
	outputs.clear();
	stopLogCleanupTimers();
}
