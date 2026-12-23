import { createHash } from "node:crypto";

const MOST = 64; // What model servers take.

/**
 * The name under which a model knows a server's tool: "server__tool". What a tool's name can't have becomes "_"; then, and when it
 * is too long or taken, a piece of a hash of both true names makes it one of its own, the same every time.
 */
export function toolName(server: string, tool: string, taken: (name: string) => boolean = () => false): string {
	const plain = `${server}__${tool}`;
	const fitted = plain.replace(/[^A-Za-z0-9_-]/gu, "_");
	if (fitted === plain && plain.length <= MOST && !taken(plain)) return plain;
	const mark = createHash("sha256").update(`${server}\0${tool}`).digest("hex").slice(0, 8);
	return `${fitted.slice(0, MOST - mark.length - 1)}_${mark}`;
}

/** A server's place in the vault: "mcp/<this>/...". */
export function vaultPlace(server: string): string {
	const plain = server.replace(/[^A-Za-z0-9._-]/gu, "_").slice(0, 40);
	return plain === server ? `mcp/${plain}` : `mcp/${plain}.${createHash("sha256").update(server).digest("hex").slice(0, 8)}`;
}

/** Whether a tool that says nothing about itself sounds as if it takes something away or shows something to the world. */
export const soundsFinal = (name: string) => /delete|drop|purge|publish|merge/i.test(name);
