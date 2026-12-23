import type { Json } from "./common";

/** One request in a format: where it goes, what is asked, and how the answer's events are read. */
export interface Talk {
	page: string; // Under the provider's address.
	body: Json;
	/** Reads one event; true at the last. It may throw a `ModelError`. */
	read(event: Json): boolean;
	/** At the end: what must go back unchanged, or null. */
	sealed(): Json;
}
