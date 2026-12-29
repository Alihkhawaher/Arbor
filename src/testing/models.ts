import { type ModelAnswer, ModelError, type ModelInfo, type ModelRequest, type Models, type Piece, type Provider, type Usage } from "../api";

export const PROVIDER: Provider = { id: "made-up", name: "Made up", known: "custom", values: { url: "http://made.up/v1" }, secrets: [] };

export const MODEL: ModelInfo = {
	id: "small", name: "Small", context: 32_000, maxOutput: 4_000, takes: ["image"], tools: true, thinking: ["off", "high"], price: null,
};

/** What the made-up model says to one request. */
export interface Turn {
	thinking?: string;
	text?: string;
	/** `args` as a text goes out as it is, also when it is broken. */
	calls?: { name: string; args: object | string }[];
	/** Fails with this, after what is above it when there is any. */
	fail?: ModelError;
	/** Waited for after the pieces and before the end; a stop ends it. */
	wait?: Promise<unknown>;
	end?: ModelAnswer["end"];
	usage?: Partial<Usage>;
}

export interface MadeUpModels extends Models {
	/** Every request, as it was when it was sent. */
	requests: ModelRequest[];
}

/** Answers the first request with the first turn, and so on. A turn can be made from its request. Text comes in pieces of 8. */
export function madeUpModels(turns: (Turn | ((request: ModelRequest) => Turn))[]): MadeUpModels {
	const requests: ModelRequest[] = [];
	let calls = 0;
	return {
		requests,
		known: [
			{ id: "custom", name: "Your own server", about: "Any server.", local: true, keyPage: "", fields: [] },
		],
		origin: ({ values: { url = "" } }) => (URL.canParse(url) ? new URL(url).origin : null),
		list: async () => [MODEL],
		async send(server, request, signal, piece) {
			requests.push(structuredClone(request));
			const next = turns[requests.length - 1];
			if (!next) throw new Error(`The made-up model has ${turns.length} turns, and this is request ${requests.length}.`);
			const turn = typeof next === "function" ? next(request) : next;
			let begun = false;
			const give = async (made: Piece) => {
				await Promise.resolve();
				if (signal.aborted) throw new ModelError("stopped", "Stopped.", 0, begun);
				begun = true;
				piece(made);
			};
			for (const type of ["thinking", "text"] as const) {
				for (const text of turn[type]?.match(/[\s\S]{1,8}/g) ?? []) await give({ type, text });
			}
			const made = [];
			for (const { name, args } of turn.calls ?? []) {
				const call = { id: `call-${++calls}`, name, args: typeof args === "string" ? args : JSON.stringify(args) };
				made.push(call);
				await give({ type: "call", id: call.id, name });
				for (const text of call.args.match(/[\s\S]{1,8}/g) ?? []) await give({ type: "args", id: call.id, text });
			}
			if (turn.wait) await Promise.race([turn.wait, stopped(signal)]);
			if (signal.aborted) throw new ModelError("stopped", "Stopped.", 0, begun);
			if (turn.fail) throw turn.fail;
			return {
				text: turn.text ?? "",
				thinking: turn.thinking ?? "",
				calls: made,
				sealed: null,
				end: turn.end ?? (made.length ? "calls" : "done"),
				usage: {
					model: { provider: server.provider.id, model: request.model.id }, at: 0, prompt: 100, cached: 0, written: 10, readSpeed: 1000,
					writeSpeed: 50, measured: false, firstPiece: 1, time: 2, drafted: 0, draftsKept: 0, cost: null, ...turn.usage,
				},
			};
		},
	};
}

function stopped(signal: AbortSignal): Promise<void> {
	return new Promise((done) => {
		if (signal.aborted) done();
		else signal.addEventListener("abort", () => done(), { once: true });
	});
}
