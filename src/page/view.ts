/** What the page takes from the runtime, and the one thing it adds. */

export * from "../view";

/** Class names, the empty ones left out. */
export const names = (...all: (string | false | null | undefined)[]): string => all.filter(Boolean).join(" ");
