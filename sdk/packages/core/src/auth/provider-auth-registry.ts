import { decodeJwtPayload, type ITelemetryService } from "@cline/shared";
import type { ProviderSettingsManager } from "../services/storage/provider-settings-manager";
import type { ProviderSettings } from "../types/provider-settings";
import { getValidOpenAICodexCredentials, loginOpenAICodex } from "./codex";
import { getValidOcaCredentials, loginOcaOAuth } from "./oca";
import type { OAuthCredentials, OAuthLoginCallbacks } from "./types";

export type ProviderOAuthCredentials = OAuthCredentials;

export interface ProviderAuthLoginInput {
	settings?: ProviderSettings;
	callbacks: OAuthLoginCallbacks;
	telemetry?: ITelemetryService;
}

export interface ProviderAuthRefreshInput {
	settings: ProviderSettings;
	credentials: ProviderOAuthCredentials;
	forceRefresh?: boolean;
	telemetry?: ITelemetryService;
}

export interface ProviderAuthSaveCredentialsInput {
	manager: ProviderSettingsManager;
	settings?: ProviderSettings;
	credentials: ProviderOAuthCredentials;
	setLastUsed?: boolean;
	save?: boolean;
}

export interface ProviderAuthHandler {
	providerId: string;
	getApiKey(settings: ProviderSettings | undefined): string | undefined;
	login(input: ProviderAuthLoginInput): Promise<ProviderOAuthCredentials>;
	refresh(
		input: ProviderAuthRefreshInput,
	): Promise<ProviderOAuthCredentials | null>;
	saveCredentials(input: ProviderAuthSaveCredentialsInput): ProviderSettings;
	isConfigured(settings: ProviderSettings | undefined): boolean;
}

function readExpiryFromToken(accessToken: string): number | null {
	const payload = decodeJwtPayload(accessToken);
	const exp = payload?.exp;
	if (typeof exp === "number" && exp > 0) {
		return exp * 1000;
	}
	return null;
}

function deriveCredentialExpiry(
	settings: ProviderSettings,
	accessToken: string,
): number {
	const explicitExpiry = settings.auth?.expiresAt;
	if (
		typeof explicitExpiry === "number" &&
		Number.isFinite(explicitExpiry) &&
		explicitExpiry > 0
	) {
		return explicitExpiry;
	}

	const jwtExpiry = readExpiryFromToken(accessToken);
	if (jwtExpiry) {
		return jwtExpiry;
	}

	// Unknown expiry should trigger refresh on next resolution.
	return Date.now() - 1;
}

function createCredentialsFromSettings(
	settings: ProviderSettings,
): ProviderOAuthCredentials | null {
	const access = settings.auth?.accessToken?.trim();
	const refreshToken = settings.auth?.refreshToken?.trim();
	if (!access || !refreshToken) {
		return null;
	}

	return {
		access,
		refresh: refreshToken,
		expires: deriveCredentialExpiry(settings, access),
		accountId: settings.auth?.accountId,
		metadata: settings.auth?.metadata,
	};
}

function saveOAuthCredentials(input: {
	manager: ProviderSettingsManager;
	providerId: string;
	settings?: ProviderSettings;
	credentials: ProviderOAuthCredentials;
	setLastUsed?: boolean;
	save?: boolean;
}): ProviderSettings {
	const auth: NonNullable<ProviderSettings["auth"]> = {
		...(input.settings?.auth ?? {}),
		accessToken: input.credentials.access,
		refreshToken: input.credentials.refresh,
		accountId: input.credentials.accountId,
		expiresAt: input.credentials.expires,
	};
	const incomingMetadata = Object.fromEntries(
		Object.entries(input.credentials.metadata ?? {}).filter(
			([, value]) => value !== undefined,
		),
	);
	const metadata = {
		...(input.settings?.auth?.metadata ?? {}),
		...incomingMetadata,
	};
	if (Object.keys(metadata).length > 0) {
		auth.metadata = metadata;
	}

	const merged: ProviderSettings = {
		...input.settings,
		provider: input.providerId as ProviderSettings["provider"],
		auth,
	};
	if (input.save !== false) {
		input.manager.saveProviderSettings(merged, {
			...(input.setLastUsed === undefined
				? {}
				: { setLastUsed: input.setLastUsed }),
			tokenSource: "oauth",
		});
	}
	return merged;
}

function createOAuthHandler(input: {
	providerId: string;
	login: (input: ProviderAuthLoginInput) => Promise<ProviderOAuthCredentials>;
	refresh: (
		input: ProviderAuthRefreshInput,
	) => Promise<ProviderOAuthCredentials | null>;
}): ProviderAuthHandler {
	return {
		providerId: input.providerId,
		getApiKey(settings) {
			return (
				settings?.auth?.accessToken?.trim() ||
				settings?.apiKey?.trim() ||
				settings?.auth?.apiKey?.trim() ||
				undefined
			);
		},
		login: input.login,
		refresh: input.refresh,
		saveCredentials(saveInput) {
			return saveOAuthCredentials({
				...saveInput,
				providerId: input.providerId,
			});
		},
		isConfigured(settings) {
			return !!settings?.auth?.accessToken;
		},
	};
}

const providerAuthHandlers = [
	createOAuthHandler({
		providerId: "oca",
		login: ({ settings, callbacks, telemetry }) =>
			loginOcaOAuth({ mode: settings?.oca?.mode, callbacks, telemetry }),
		refresh: ({ settings, credentials, forceRefresh, telemetry }) =>
			getValidOcaCredentials(
				credentials,
				{ forceRefresh, telemetry },
				{ mode: settings.oca?.mode, telemetry },
			),
	}),
	createOAuthHandler({
		providerId: "openai-codex",
		login: ({ callbacks, telemetry }) =>
			loginOpenAICodex({
				onAuth: callbacks.onAuth,
				onPrompt: callbacks.onPrompt,
				onProgress: callbacks.onProgress,
				onManualCodeInput: callbacks.onManualCodeInput,
				telemetry,
			}),
		refresh: ({ credentials, forceRefresh, telemetry }) =>
			getValidOpenAICodexCredentials(credentials, { forceRefresh, telemetry }),
	}),
] as const satisfies readonly ProviderAuthHandler[];

const providerAuthHandlerById = new Map<string, ProviderAuthHandler>(
	providerAuthHandlers.map((handler) => [handler.providerId, handler]),
);

export function getProviderAuthHandler(
	providerId: string,
): ProviderAuthHandler | undefined {
	return providerAuthHandlerById.get(providerId.trim().toLowerCase());
}

export function isOAuthProvider(providerId: string): boolean {
	return getProviderAuthHandler(providerId) !== undefined;
}

export function resolveProviderApiKeyFromSettings(
	manager: ProviderSettingsManager,
	providerId: string,
): string | undefined {
	return getPersistedProviderApiKey(
		providerId,
		manager.getProviderSettings(providerId),
	);
}

export async function loginAndSaveProviderOAuthCredentials(
	manager: ProviderSettingsManager,
	providerId: string,
	input: {
		callbacks: OAuthLoginCallbacks;
		telemetry?: ITelemetryService;
		/** Make this the last-used provider (default true). */
		setLastUsed?: boolean;
	},
): Promise<ProviderSettings> {
	const handler = getProviderAuthHandler(providerId);
	if (!handler) {
		throw new Error(`Provider "${providerId}" does not support OAuth login`);
	}
	const existing = manager.getProviderSettings(handler.providerId);
	const credentials = await handler.login({
		settings: existing,
		callbacks: input.callbacks,
		telemetry: input.telemetry,
	});
	return handler.saveCredentials({
		manager,
		settings: existing,
		credentials,
		setLastUsed: input.setLastUsed,
	});
}

export function getProviderOAuthCredentialsFromSettings(
	providerId: string,
	settings: ProviderSettings,
): ProviderOAuthCredentials | null {
	return isOAuthProvider(providerId)
		? createCredentialsFromSettings(settings)
		: null;
}

export function saveProviderOAuthCredentials(input: {
	manager: ProviderSettingsManager;
	providerId: string;
	settings?: ProviderSettings;
	credentials: ProviderOAuthCredentials;
	setLastUsed?: boolean;
	save?: boolean;
}): ProviderSettings {
	const handler = getProviderAuthHandler(input.providerId);
	if (!handler) {
		throw new Error(
			`Provider "${input.providerId}" does not support OAuth credentials`,
		);
	}
	return handler.saveCredentials({
		manager: input.manager,
		settings: input.settings,
		credentials: input.credentials,
		setLastUsed: input.setLastUsed,
		save: input.save,
	});
}

/** ClinePass is gone from Arbor, but earlier versions saved settings for it. */
export function isRemovedProvider(providerId: string): boolean {
	return providerId.trim().toLowerCase() === "cline-pass";
}

/**
 * Arbor does not sign in to Cline. A sign-in token that an earlier version (or
 * Cline itself) saved for `cline` or `cline-pass` stays in the file, but it is
 * not an API key and nothing here can refresh it, so it is never used.
 */
export function hasOnlyApiKeyAuth(providerId: string): boolean {
	return (
		providerId.trim().toLowerCase() === "cline" || isRemovedProvider(providerId)
	);
}

export function getPersistedProviderApiKey(
	providerId: string,
	settings?: ProviderSettings,
): string | undefined {
	const handler = getProviderAuthHandler(providerId);
	if (handler) {
		return handler.getApiKey(settings);
	}

	return (
		(hasOnlyApiKeyAuth(providerId)
			? undefined
			: settings?.auth?.accessToken?.trim()) ||
		settings?.apiKey?.trim() ||
		settings?.auth?.apiKey?.trim() ||
		undefined
	);
}
