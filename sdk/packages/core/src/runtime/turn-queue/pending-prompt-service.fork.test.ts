// Fork: sendSoon (on unless the fork's settings file says false). A message typed while a turn runs goes in at the
// next model request, through the same door as a steer, instead of waiting for the whole turn to end.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	type PendingPromptQueueState,
	PendingPromptService,
} from "./pending-prompt-service";

describe("PendingPromptService, fork sendSoon", () => {
	let dir: string;
	let previous: string | undefined;
	let state: PendingPromptQueueState;
	const service = new PendingPromptService();
	beforeEach(() => {
		previous = process.env.CLINE_DATA_DIR;
		dir = mkdtempSync(join(tmpdir(), "send-soon-"));
		mkdirSync(join(dir, "settings"));
		process.env.CLINE_DATA_DIR = dir;
		state = { pendingPrompts: [] };
	});
	afterEach(() => {
		if (previous === undefined) delete process.env.CLINE_DATA_DIR;
		else process.env.CLINE_DATA_DIR = previous;
		rmSync(dir, { recursive: true, force: true });
	});

	it("hands out the first queued message when there is no steer", () => {
		service.enqueue(state, { prompt: "first", delivery: "queue" });
		service.enqueue(state, { prompt: "second", delivery: "queue" });
		expect(service.consumeSteer(state).entry?.prompt).toBe("first");
		expect(state.pendingPrompts.map((p) => p.prompt)).toEqual(["second"]);
	});

	it("still takes a steer first", () => {
		service.enqueue(state, { prompt: "queued", delivery: "queue" });
		service.enqueue(state, { prompt: "steered", delivery: "steer" });
		expect(service.consumeSteer(state).entry?.prompt).toBe("steered");
	});

	it("leaves a message with images or files for its own turn", () => {
		service.enqueue(state, {
			prompt: "look",
			delivery: "queue",
			userImages: ["data:image/png;base64,AAAA"],
		});
		expect(service.consumeSteer(state).entry).toBeUndefined();
		state = { pendingPrompts: [] };
		service.enqueue(state, {
			prompt: "read",
			delivery: "queue",
			userFiles: ["/a.txt"],
		});
		expect(service.consumeSteer(state).entry).toBeUndefined();
	});

	it("waits for the end of the turn when the settings file turns it off", () => {
		writeFileSync(
			join(dir, "settings", "fix-cline-patches.json"),
			JSON.stringify({ cache: { sendSoon: false } }),
		);
		service.enqueue(state, { prompt: "first", delivery: "queue" });
		expect(service.consumeSteer(state).entry).toBeUndefined();
		expect(service.shiftNext(state).entry?.prompt).toBe("first");
	});
});
