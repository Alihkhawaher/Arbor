/** Settings as a table: a part lists its own, the engine keeps the values, and the settings screen draws itself from the list. */

export type SettingValue = boolean | number | string | string[];

export type SettingKind =
	| { type: "switch" | "list" | "folder" }
	| { type: "number"; min: number; max: number; step: number; unit: string }
	| { type: "text"; lines: boolean } // `lines`: a large box.
	| { type: "choice"; choices: { value: string; label: string }[] }
	| { type: "model" }; // A model out of those the user has, as "provider/model"; empty: none.

export interface Setting {
	key: string; // By part and name, e.g. "commands.timeout". It never changes: it is what the file holds.
	page: string; // The heading it stands under, e.g. "Approvals".
	label: string; help: string; // `help`: one or two sentences.
	kind: SettingKind; default: SettingValue;
}

/** Whether a value is one this setting can have. The engine takes no other, from a page or from the file. */
export function fits({ kind }: Setting, value: unknown): value is SettingValue {
	if (kind.type === "switch") return typeof value === "boolean";
	if (kind.type === "number") return typeof value === "number" && value >= kind.min && value <= kind.max;
	if (kind.type === "choice") return kind.choices.some((choice) => choice.value === value);
	if (kind.type === "list") return Array.isArray(value) && value.every((entry) => typeof entry === "string");
	return typeof value === "string";
}
