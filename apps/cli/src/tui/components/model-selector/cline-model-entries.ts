import type {
	ClineRecommendedModel,
	ClineRecommendedModelsData,
} from "@cline/core";

export type ClineModelPickerTier = "recommended" | "free";

export interface ClineModelPickerItem {
	kind: "model";
	model: ClineRecommendedModel;
	tier: ClineModelPickerTier;
}

export interface ClineModelPickerBrowse {
	kind: "browse";
}

export type ClineModelPickerEntry =
	| ClineModelPickerItem
	| ClineModelPickerBrowse;

export const CLINE_MODEL_PICKER_TIER_LABELS: Record<
	ClineModelPickerTier,
	string
> = {
	recommended: "Recommended",
	free: "Free",
};

// Featured entries for the sectioned picker: Recommended/Free with a browse-all
// escape into the full catalog.
export function buildFeaturedModelEntries(
	data: ClineRecommendedModelsData,
): ClineModelPickerEntry[] {
	const entries: ClineModelPickerEntry[] = [];
	for (const m of data.recommended) {
		entries.push({ kind: "model", model: m, tier: "recommended" });
	}
	for (const m of data.free) {
		entries.push({ kind: "model", model: m, tier: "free" });
	}
	entries.push({ kind: "browse" });
	return entries;
}
