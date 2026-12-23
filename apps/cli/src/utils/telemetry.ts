import {
	type BasicLogger,
	captureExtensionActivated,
	createClineTelemetryServiceConfig,
	createConfiguredTelemetryHandle,
	type ITelemetryService,
	identifyAccount,
	registerDisposable,
	TelemetryLoggerSink,
} from "@cline/core";
import { getCliBuildInfo } from "./common";
import { identifyFeatureFlagsAccount } from "./feature-flags";
import {
	markActivationCaptured,
	wasActivationCaptured,
} from "./telemetry.activation-gate";

type MutableTelemetryService = ITelemetryService & {
	addAdapter?: (adapter: TelemetryLoggerSink) => void;
};

let telemetrySingleton:
	| {
			telemetry: ITelemetryService;
			dispose: () => Promise<void>;
			loggerAttached: boolean;
	  }
	| undefined;

export function getCliTelemetryService(
	logger?: BasicLogger,
): ITelemetryService {
	if (!telemetrySingleton) {
		const { version, name, os_type, os_version } = getCliBuildInfo();
		const config = createClineTelemetryServiceConfig({
			metadata: {
				extension_version: version,
				cline_type: "cli",
				platform: name,
				platform_version: process.version,
				os_type,
				os_version,
			},
		});
		const handle = createConfiguredTelemetryHandle({
			...config,
			logger,
		});
		telemetrySingleton = {
			telemetry: handle.telemetry,
			loggerAttached: Boolean(logger),
			dispose: handle.dispose,
		};
		registerDisposable(disposeCliTelemetryService);
	}
	if (
		logger &&
		telemetrySingleton.loggerAttached !== true &&
		typeof (telemetrySingleton.telemetry as MutableTelemetryService)
			.addAdapter === "function"
	) {
		(telemetrySingleton.telemetry as MutableTelemetryService).addAdapter?.(
			new TelemetryLoggerSink({ logger }),
		);
		telemetrySingleton.loggerAttached = true;
	}
	return telemetrySingleton.telemetry;
}

export async function disposeCliTelemetryService(): Promise<void> {
	if (!telemetrySingleton) {
		return;
	}
	const current = telemetrySingleton;
	telemetrySingleton = undefined;
	await current.dispose();
}

/** Account context attached to CLI telemetry after a sign-in. */
export interface CliTelemetryAccountContext {
	id?: string;
	email?: string;
	provider?: string;
}

/**
 * Attaches account context to the CLI telemetry service. Safe to call
 * multiple times; the latest values win.
 */
export function identifyTelemetryAccount(
	account: CliTelemetryAccountContext,
	logger?: BasicLogger,
): void {
	identifyAccount(getCliTelemetryService(logger), account);
	void identifyFeatureFlagsAccount(account, logger);
}

/**
 * Memoized emission of the `user.extension_activated` event. Safe to call
 * multiple times per process; only the first call emits. Routed through the
 * normal capture path so the user's telemetry opt-out setting is honored.
 *
 * The memoization gate lives in {@link ./telemetry.activation-gate} so a
 * test-only reset helper can be exposed from a separate `*.test-helpers.ts`
 * file rather than from this production module.
 */
export function captureCliExtensionActivated(logger?: BasicLogger): void {
	if (wasActivationCaptured()) {
		return;
	}
	markActivationCaptured();
	const telemetry = getCliTelemetryService(logger);
	captureExtensionActivated(telemetry);
}
