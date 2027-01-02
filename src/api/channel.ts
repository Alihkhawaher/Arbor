/**
 * The channel between a page and the program: questions with their answers, and events. The same over `postMessage` in VS Code
 * and over a WebSocket of this computer; each has a `Port` of a few lines. Both sides are typed by `Program` alone.
 */

import type { Event } from "./chat";
import { ModelError } from "./models";
import type { Program } from "./program";

export type Service = Exclude<keyof Program, "listen">;

/** By name, so that none can be forgotten. */
const SERVICES = Object.keys({
	backend: 1, accounts: 1, shell: 1, workspace: 1, mcp: 1, vault: 1, vaultSync: 1, connectors: 1, media: 1, memory: 1, browser: 1, schedules: 1, history: 1, files: 1, notices: 1, privacy: 1,
} satisfies Record<Service, 1>) as Service[];

export type ToProgram = { ask: number; of: Service; call: string; args: unknown[] };
export type ToPage = { answer: number; value: unknown } | { answer: number; error: string; loads?: true } | { event: Event };

/** One end of a connection. Messages arrive whole and in order, or the connection is lost. */
export interface Port<Out, In> {
	send(message: Out): void;
	/** Set by `serve` or `connect`. */
	receive: (message: In) => void;
}

const LOST = "The connection to Arbor is lost.";
type Method = (...args: unknown[]) => Promise<unknown>;

/**
 * Answers one page. The changes of a chat go to it only while it has the chat open. Call what it returns when the page is gone:
 * a closed tab says no goodbye, so the chats it still has open are closed for it.
 */
export function serve(program: Program, port: Port<ToPage, ToProgram>): () => void {
	/** How often each chat is open in this page. */
	const open = new Map<string, number>();
	const count = (session: string, by: number) => {
		const now = (open.get(session) ?? 0) + by;
		if (now > 0) open.set(session, now);
		else open.delete(session);
	};
	/** The same, but only once the program has said that it is open. */
	const held: string[] = [];
	let gone = false;
	const close = (session: string) => void program.backend.close(session).catch(() => {});
	const leave = program.listen((event) => {
		if (event.type !== "chat" || open.has(event.session)) port.send({ event });
	});
	port.receive = async ({ ask, of, call, args }) => {
		if (gone) return;
		try {
			const service = SERVICES.includes(of) ? (program[of] as unknown as Record<string, Method>) : undefined;
			if (!service || call in Object.prototype || typeof service[call] !== "function") {
				throw new Error(`Arbor has no "${of}.${call}".`);
			}
			// Before the call, so that no change is lost between the chat's copy and the first event.
			const session = of === "backend" && (call === "open" || call === "close") ? String(args[0]) : null;
			if (session !== null) count(session, call === "open" ? 1 : -1);
			if (session !== null && call === "close" && held.includes(session)) held.splice(held.indexOf(session), 1);
			let value: unknown;
			try {
				value = (await service[call](...args)) ?? null;
			} catch (error) {
				if (session !== null && call === "open") count(session, -1);
				throw error;
			}
			if (session !== null && call === "open") {
				if (gone) close(session);
				else held.push(session);
			}
			if (!gone) port.send({ answer: ask, value });
		} catch (error) {
			if (!gone) port.send({ answer: ask, error: error instanceof Error ? error.message : String(error), ...(error instanceof ModelError && error.loads && { loads: true as const }) });
		}
	};
	return () => {
		if (gone) return;
		gone = true;
		leave();
		held.splice(0).forEach(close);
	};
}

/** The program, as a page has it. `lost` ends it: every question that waits fails, as do later ones. Then connect anew and open the chat again. */
export function connect(port: Port<ToProgram, ToPage>): { program: Program; lost(): void } {
	const waiting = new Map<number, { done(value: unknown): void; fail(error: Error): void }>();
	const listeners = new Set<(event: Event) => void>();
	let last = 0;
	let gone = false;
	port.receive = (message) => {
		if ("event" in message) {
			for (const hear of listeners) hear(message.event);
			return;
		}
		const asked = waiting.get(message.answer);
		waiting.delete(message.answer);
		if ("error" in message) asked?.fail(message.loads ? new ModelError("busy", message.error, 0, false, true) : new Error(message.error));
		else asked?.done(message.value);
	};
	const ask = (of: Service, call: string, args: unknown[]) =>
		new Promise((done, fail) => {
			if (gone) return fail(new Error(LOST));
			waiting.set(++last, { done, fail });
			port.send({ ask: last, of, call, args });
		});
	// A promise that gives a service looks for `then`.
	const get = (of: Service) => (_: object, call: string | symbol) =>
		typeof call === "symbol" || call === "then" ? undefined : (...args: unknown[]) => ask(of, call, args);
	const program = {
		listen(hear: (event: Event) => void) {
			listeners.add(hear);
			return () => void listeners.delete(hear);
		},
		...Object.fromEntries(SERVICES.map((of) => [of, new Proxy({}, { get: get(of) })])),
	} as unknown as Program;
	return {
		program,
		lost() {
			gone = true;
			for (const { fail } of waiting.values()) fail(new Error(LOST));
			waiting.clear();
		},
	};
}
