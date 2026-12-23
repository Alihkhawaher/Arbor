import type { ProviderSettings } from "@cline/core";

export const CLINE_SIGN_IN_REMOVED_MESSAGE =
	'Arbor no longer signs in to Cline. Add a Cline API key or choose another provider: run "arbor auth".';

export const CLINE_PASS_REMOVED_MESSAGE =
	'ClinePass is no longer available in Arbor. Choose another provider: run "arbor auth".';

/**
 * Why a saved provider choice cannot run any more, or undefined when it can.
 * `apiKey` is a key given from outside the saved settings (`--key`, the
 * environment). Nothing saved is changed.
 */
export function getRetiredProviderMessage(
	providerId: string,
	settings?: ProviderSettings,
	apiKey?: string,
): string | undefined {
	if (providerId === "cline-pass") {
		return CLINE_PASS_REMOVED_MESSAGE;
	}
	if (providerId !== "cline") {
		return undefined;
	}
	const hasKey = [
		apiKey,
		process.env.CLINE_API_KEY,
		settings?.apiKey,
		settings?.auth?.apiKey,
	].some((key) => key?.trim());
	return !hasKey && settings?.auth?.accessToken?.trim()
		? CLINE_SIGN_IN_REMOVED_MESSAGE
		: undefined;
}
