/** Cline's own service, used with an API key. */
export function isClineManagedProvider(provider: string | undefined) {
	return provider === "cline"
}

/** Earlier versions kept the token of a Cline sign-in where the API key goes. It is left there, not used. */
export function isOldClineSignInToken(value: string): boolean {
	return value.trim().toLowerCase().startsWith("workos:")
}

/** Shown when a task is started on Cline without an API key, also to someone who was signed in before. */
export const CLINE_API_KEY_NEEDED_MESSAGE =
	"Arbor does not sign in to Cline. Add a Cline API key in Settings, or choose another provider."

export const CLINE_PASS_GONE_MESSAGE = "ClinePass is no longer available in Arbor. Choose another provider in Settings."
