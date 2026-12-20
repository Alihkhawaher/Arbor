import type {
	GatewayResolvedProviderConfig,
	MediaBudgetOptions,
} from "@cline/shared";

/** Fork: the media limits the model's server reported, put in the provider's options by the session. */
export function readMediaBudget(
	config: GatewayResolvedProviderConfig | undefined,
): MediaBudgetOptions | undefined {
	const budget = config?.options?.mediaBudget;
	return budget !== null && typeof budget === "object"
		? (budget as MediaBudgetOptions)
		: undefined;
}
