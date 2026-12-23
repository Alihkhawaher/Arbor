const CLINE_FREE_MODEL_LIMIT_MARKER = "free limit reached on model";
const CLINE_FREE_MODEL_LIMIT_RETRY_MARKER = "try again in ";
const CLINE_MODEL_NOT_FOUND_MARKER = "model not found";

export class ClineFreeModelLimitError extends Error {
	public readonly providerId?: string;

	constructor(message: string, providerId?: string) {
		super(message);
		this.name = "ClineFreeModelLimitError";
		this.providerId = providerId;
	}
}

export function isClineFreeModelLimitError(
	error: unknown,
): error is ClineFreeModelLimitError {
	return error instanceof ClineFreeModelLimitError;
}

export function isClineFreeModelLimitMessage(text: string): boolean {
	return text.toLowerCase().includes(CLINE_FREE_MODEL_LIMIT_MARKER);
}

export function isClineModelNotFoundMessage(text: string): boolean {
	return text.toLowerCase().includes(CLINE_MODEL_NOT_FOUND_MARKER);
}

export function extractClineFreeModelLimitResetTime(
	text: string,
): string | undefined {
	const message = text.toLowerCase();
	const resetStart = message.indexOf(CLINE_FREE_MODEL_LIMIT_RETRY_MARKER);
	if (resetStart === -1) {
		return undefined;
	}

	const resetTime = message
		.slice(resetStart + CLINE_FREE_MODEL_LIMIT_RETRY_MARKER.length)
		.trim();
	return resetTime || undefined;
}
