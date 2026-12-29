import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { type ModelRequest, OWN, type Private } from "../api";
import { MODEL, PROVIDER } from "../testing";
import { ADVISES } from "./adviser";
import { end, kit, type Kit, tool, until } from "./kit.test";
import { LogFile } from "./log";

afterEach(end);

const MODEL_NAME = `${PROVIDER.id}/${MODEL.id}`;
const give = (command: string) => ({ calls: [{ name: "arbor", args: { command } }] });
const isAdviser = ({ system }: ModelRequest) => system === ADVISES;
const ofAdviser = (it: Kit) => it.models.requests.filter(isAdviser);
const words = (request: ModelRequest) => JSON.stringify(request.messages);
const advisers = async (it: Kit) => (await it.backend.sessions()).filter(({ adviser }) => adviser);
/** What an agent does with its turns; an adviser that is asked says so. */
const acts = (...turns: object[]) => {
	const left = [...turns];
	return Array(20).fill((request: ModelRequest) => (isAdviser(request) ? { text: "ADVICE: do it in steps." } : (left.shift() ?? { text: "Noted." })));
};
const results = (it: Kit) => it.models.requests.flatMap(({ messages }) => {
	const last = messages.at(-1);
	return last?.role === "results" ? last.results.map(({ text }) => text) : [];
});

test("the first question comes back with what may go out, the second goes to a session with nothing but the question", async () => {
	const it = await kit(acts(give("/advisor Which way?"), give("/advisor Which way, with A or B?"), { text: "I wait." }, { text: "So I do it." }), [tool("look")]);
	await it.backend.set(OWN.adviser, MODEL_NAME);
	await it.backend.set("rules.own", "MY RULE");
	const id = await it.start("Build the shop of the Hat Company");
	await until(async () => (await it.rows(id)).includes("text: So I do it."));
	const [first, second] = await it.tools(id);
	// Nothing failed, and the row doesn't say that it was sent.
	expect([first.state, first.title, second.state]).toEqual(["done", "Read what may go to an adviser", "done"]);
	expect(first.output).toContain("Not sent yet.");
	expect([second.title, second.detail]).toEqual(["Ask the adviser", "Which way, with A or B?"]);
	const [asked, ...more] = ofAdviser(it);
	expect(more).toEqual([]);
	expect(asked.tools).toEqual([]);
	expect(words(asked)).toContain("Which way, with A or B?");
	// Neither the session's name, nor its id, a folder, a rule or a mode.
	for (const secret of ["Hat Company", id, it.folder, "MY RULE", "session", "mode"]) expect(words(asked).includes(secret)).toBe(false);
	const [adviser] = await advisers(it);
	expect(adviser).toMatchObject({ parent: id, id: second.session, adviser: true, folder: join(it.data, "advisers") });
	// Its answer came by itself.
	expect((await it.rows(id)).filter((row) => row === "message: ADVICE: do it in steps.")).toHaveLength(1);
	expect(it.copies.filter((copy) => copy.startsWith("make"))).toHaveLength(2);
});

test("the next question goes to the same adviser, one for another model to its own, and what the user asks there stays there", async () => {
	const it = await kit(acts(give("advisor one"), give("advisor one"), give(`/adviser ${PROVIDER.id}/other two`), give("/advisor three"), { text: "Good." }));
	it.models.list = async () => [MODEL, { ...MODEL, id: "other", name: "Other" }];
	await it.backend.models(PROVIDER.id, true);
	await it.backend.set(OWN.adviser, MODEL_NAME);
	const id = await it.start("Go");
	await until(async () => (await it.rows(id)).filter((row) => row.startsWith("message: ADVICE")).length === 3 || ofAdviser(it).length === 3);
	await it.rests(id);
	const all = await advisers(it);
	expect(all.map(({ model }) => model?.model).toSorted()).toEqual([MODEL.id, "other"].toSorted());
	expect((await it.tools(id)).map(({ state }) => state)).toEqual(["done", "done", "done", "done"]);
	const mine = all.find(({ model }) => model?.model === MODEL.id)!;
	await it.rests(mine.id);
	const before = (await it.rows(id)).length;
	await it.backend.send(mine.id, { text: "And what do you think of hats?", files: [] });
	await until(() => it.models.requests.some((request) => isAdviser(request) && words(request).includes("hats")));
	await it.rests(mine.id);
	expect((await it.rows(id)).length).toBe(before);
});

test("what the filter finds isn't sent: the agent hears what and where, not the value, and the user isn't asked", async () => {
	const seen: string[] = [];
	const one: Private = { mark: "m", what: "a mail address", place: "line 1", path: null, line: 0 };
	const findPrivate = async (text: string) => (seen.push(text), text.includes("@") ? [one, one] : []);
	const it = await kit(acts(give("/advisor x"), give("/advisor Is a@b.example fine?"), give("/advisor Is MAIL-1 fine?"), { text: "ok" }), [], { findPrivate });
	await it.backend.set(OWN.adviser, MODEL_NAME);
	const id = await it.start("Go");
	await until(() => ofAdviser(it).length === 1);
	await it.rests(id);
	expect(seen).toEqual(["Is a@b.example fine?", "Is MAIL-1 fine?"]);
	const [, refused] = await it.tools(id);
	expect(refused.state).toBe("failed");
	expect(refused.output.split("- a mail address, line 1")).toHaveLength(2);
	expect(refused.output.includes("a@b.example")).toBe(false);
	expect(words(ofAdviser(it)[0]).includes("a@b.example")).toBe(false);
	expect((await it.tools(id)).every(({ ask }) => ask === null)).toBe(true);
});

test("without an adviser the user is asked once which model it is; then the question goes out, and the choice stays", async () => {
	const it = await kit(acts(give("/advisor x"), give("/advisor x"), { text: "ok" }));
	const id = await it.start("Go");
	const call = await it.waits(id);
	expect(call.ask).toMatchObject({ type: "question", models: true, options: [MODEL_NAME] });
	await it.backend.answer(id, call.id, { type: "question", text: MODEL_NAME });
	await until(() => ofAdviser(it).length === 1);
	expect((await it.backend.settings()).values[OWN.adviser]).toBe(MODEL_NAME);
	const other = await it.start();
	it.models.requests.length = 0;
	await it.backend.send(other, { text: "Hello", files: [] });
	await it.rests(other);
	expect((await it.tools(other)).some(({ ask }) => ask)).toBe(false);
});

test("an answer that is no model sends nothing, and the agent has the user's words", async () => {
	const it = await kit(acts(give("/advisor x"), give("/advisor x"), { text: "Then without." }));
	const id = await it.start("Go");
	const call = await it.waits(id);
	await it.backend.answer(id, call.id, { type: "question", text: "Do it yourself" });
	await it.rests(id);
	expect((await it.tools(id))[1].output).toContain("Do it yourself");
	expect([await advisers(it), (await it.backend.settings()).values[OWN.adviser]]).toEqual([[], ""]);
});

test("the agent's own commands work, and the user's are refused with the way to them", async () => {
	const it = await kit(acts({ calls: ["help", "/models", "/models nothing-like-it", "/rewind", "/permission bypass", "/dance"].map((command) => ({ name: "arbor", args: { command } })) }, { text: "ok" }));
	const id = await it.start("Go", { mode: "plan" });
	await it.rests(id);
	const [help, models, none, rewind, permission, dance] = results(it);
	expect(help).toContain("/rewind: ");
	expect(help).toContain("(only the user)");
	expect(models).toContain(MODEL_NAME);
	expect(none).toContain("No model");
	for (const [text, name] of [[rewind, "/rewind"], [permission, "/permission"]]) expect(text).toContain(`Only the user gives ${name}`);
	expect(dance).toContain("/help, /models, /advisor");
	expect((await it.info(id)).asking).toBe("auto");
});

test("/advisor from the user reaches the agent with how to do it, also mistyped, and other words don't", async () => {
	const it = await kit(acts());
	const id = await it.start("/advisor how do I store hats?");
	await it.rests(id);
	const last = () => words(it.models.requests.at(-1)!);
	expect(last()).toContain("The user wants you to ask their adviser");
	expect(last()).toContain("the tool arbor");
	expect((await it.rows(id))[0]).toBe("message: /advisor how do I store hats?");
	const said = async (text: string) => {
		const from = it.models.requests.length;
		await it.backend.send(id, { text, files: [] });
		await it.rests(id);
		const { messages } = it.models.requests[from];
		return JSON.stringify(messages.at(-1));
	};
	expect(await said("/advicer again?")).toContain("The user wants you to ask");
	for (const text of ["Try /advisor when you are stuck", "Read /admin/scanner.ts", "Look at src/adviser", "/address/bar"]) expect((await said(text)).includes("stronger model")).toBe(false);
});

test("a chat from before the tool asks by send_to_session, and hears so when the user speaks of it", async () => {
	const send = (message: string) => ({ calls: [{ name: "send_to_session", args: { session: "adviser", message } }] });
	const it = await kit(acts({ text: "Hello." }, send("/advisor Which?"), send("/advisor Which?"), { text: "ok" }));
	await it.backend.set(OWN.adviser, MODEL_NAME);
	const id = await it.start();
	const log = new LogFile(join(it.data, "sessions", id, "log.jsonl"));
	log.add({ t: "head", id: log.next++, system: "OLD", rules: "", tools: [{ name: "send_to_session", about: "", schema: {} }] });
	log.close();
	await it.backend.send(id, { text: "Hello", files: [] });
	await it.rests(id);
	await it.backend.send(id, { text: "If you are stuck, use /adviser", files: [] });
	await until(() => ofAdviser(it).length === 1);
	expect(it.models.requests.some((request) => words(request).includes('send_to_session, with \\"adviser\\" as the session'))).toBe(true);
	expect(words(ofAdviser(it)[0])).toContain("Which?");
	expect(words(ofAdviser(it)[0]).includes("/advisor")).toBe(false);
	expect((await it.tools(id)).map(({ title, state }) => [title, state])).toEqual([["Read what may go to an adviser", "done"], ["Ask the adviser", "done"]]);
});

test("another session can't write to an adviser, as its answers go to the one that has it; Secure and Plan may ask their own", async () => {
	const it = await kit(acts(give("/advisor x"), give("/advisor x"), { text: "ok" }));
	await it.backend.set(OWN.adviser, MODEL_NAME);
	const id = await it.start("Go", { asking: "secure", mode: "plan" });
	await until(() => ofAdviser(it).length === 1);
	await it.rests(id);
	const [{ id: adviser }] = await advisers(it);
	it.models.requests.length = 0;
	const others = await kit([{ calls: [{ name: "send_to_session", args: { session: adviser, message: "Hi" } }] }, { text: "ok" }], [], { data: it.data });
	const other = await others.start("Go");
	await others.rests(other);
	expect((await others.tools(other))[0].output).toContain("the adviser of another session");
});
