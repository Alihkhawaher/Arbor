import { release } from "node:os";
import {
	claimHubLauncherIdentity,
	createClineTelemetryServiceConfig,
	type HubLauncherIdentity,
	type ITelemetryService,
	readHubLauncherIdentity,
} from "@cline/shared";
import { createConfiguredTelemetryHandle } from "../../services/telemetry/OpenTelemetryProvider";
import { CORE_BUILD_VERSION } from "../../version";
import { resolveHubBuildId } from "../discovery";

const DISPOSE_FLUSH_TIMEOUT_MS = 5_000;

export interface HubDaemonTelemetry {
	readonly telemetry: ITelemetryService;
	/** Who started this daemon, as published on its telemetry resource. */
	readonly launcher?: HubLauncherIdentity;
	/** Flushes pending batches and disposes the underlying provider. */
	dispose(): Promise<void>;
}

/**
 * Resource attributes that say whose build is hosting the sessions. One hub
 * serves every Cline client on the machine, and a session only carries its
 * own client's name/version (`clientName: cline-desktop`), so without these
 * a desktop trace cannot be told apart from "desktop session on a hub the
 * CLI started" - which decides whether a build-specific telemetry gap is the
 * desktop's or the CLI's. Values are low-cardinality identifiers, never paths.
 */
export function hubDaemonResourceAttributes(
	launcher: HubLauncherIdentity | undefined = readHubLauncherIdentity(),
	options: { buildId?: string; execPath?: string } = {},
): Record<string, string> {
	const buildId = options.buildId ?? resolveHubBuildId();
	const execPath = options.execPath ?? process.execPath ?? "";
	return {
		"cline.hub.build_id": buildId,
		// Executable name only: cline-cli (bundled by the desktop), cline
		// (npm), code-sidecar (older desktop), bun/node (source runs). Split on
		// both separators so a Windows path read on any platform strips too.
		"cline.hub.runtime": (execPath.split(/[\\/]/).pop() ?? "").replace(
			/\.exe$/i,
			"",
		),
		"cline.hub.launcher.client": launcher?.client ?? "unknown",
		"cline.hub.launcher.version": launcher?.version ?? "unknown",
		"cline.hub.launcher.transport": launcher?.transport ?? "local",
	};
}

/**
 * Telemetry for the detached hub daemon process.
 *
 * The daemon hosts the `LocalRuntimeHost` that emits `task.conversation_turn`
 * and `task.tokens` for every hub-backed session, so without its own handle
 * those events are dropped entirely - sessions bill on the backend while
 * reporting nothing to OTel.
 */
export function createHubDaemonTelemetry(): HubDaemonTelemetry {
	// Claim rather than read: sessions this daemon hosts spawn processes that
	// inherit its environment, and a hub one of them starts must record its
	// own launcher, not this one's.
	const launcher = claimHubLauncherIdentity();
	const config = createClineTelemetryServiceConfig({
		// Spans carry only the OTel resource, not per-event metadata, so the
		// daemon needs its own service identity: it ships in the same binary
		// as the CLI, and without this its traces would be indistinguishable
		// from CLI-local ones (`service.name: cline`).
		serviceName: "cline-hub-daemon",
		serviceVersion: CORE_BUILD_VERSION,
		metadata: {
			extension_version: CORE_BUILD_VERSION,
			// "hub", not "cli": daemon-hosted sessions can be triggered by the
			// CLI, desktop app, or connectors, so daemon-emitted events must be
			// distinguishable from the CLI process's own events.
			cline_type: "hub",
			platform: "cline-hub-daemon",
			platform_version: process.version,
			os_type: process.platform,
			os_version: release(),
		},
	});
	const handle = createConfiguredTelemetryHandle({
		...config,
		resourceAttributes: hubDaemonResourceAttributes(launcher),
	});

	return {
		telemetry: handle.telemetry,
		launcher,
		dispose: async (): Promise<void> => {
			// dispose only runs on the daemon's way out; a hung exporter must
			// never keep a crashed daemon alive (holding the hub port), so
			// the flush races a hard deadline.
			let deadline: ReturnType<typeof setTimeout> | undefined;
			await Promise.race([
				(async (): Promise<void> => {
					await handle.flush();
					await handle.dispose();
				})(),
				new Promise<void>((resolve) => {
					deadline = setTimeout(resolve, DISPOSE_FLUSH_TIMEOUT_MS);
					deadline.unref?.();
				}),
			]);
			clearTimeout(deadline);
		},
	};
}
