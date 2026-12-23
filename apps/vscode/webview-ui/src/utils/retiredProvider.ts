/**
 * The provider id Arbor no longer offers. Settings saved by an earlier install can
 * still name it: such a selection counts as no provider chosen. The saved value
 * stays as it is until the user chooses another.
 */
export const RETIRED_PROVIDER_ID = "cline-pass"

export const RETIRED_PROVIDER_NOTE = "ClinePass is no longer available in Arbor. Choose another provider."

export function isRetiredProvider(providerId: string | undefined): boolean {
	return providerId === RETIRED_PROVIDER_ID
}
