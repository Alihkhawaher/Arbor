// Runs one action of a connector for Arbor, in a process of its own: what was just changed is read anew, and one that hangs or
// crashes takes nothing else along. One request comes in: { op: "describe" | "run", file, action, args, connector, data }.
// Out go { type: "log", text }, { type: "secret", id, op, name, value }, and at the end one of
// { type: "result", value }, { type: "refused", text } (the guard's check said no) and { type: "error", text }.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import Module from "node:module";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const send = (message) => new Promise((done) => (process.send ? process.send(message, () => done()) : done()));
const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const words = (error) => (error instanceof Error ? error.message : String(error));

function log(...parts) {
	const text = parts.map((part) => {
		try {
			return typeof part === "string" ? part : part instanceof Error ? part.message : JSON.stringify(part);
		} catch {
			return String(part);
		}
	}).join(" ");
	void send({ type: "log", text });
}
for (const name of ["log", "info", "warn", "error", "debug"]) console[name] = log;

/** The short forms written out: a reason alone blocks, a function alone is the check. */
function wholeGuard({ guard }) {
	if (typeof guard === "string") return { why: guard, blocked: true };
	if (typeof guard === "function") return { why: "Its own check must pass first.", check: guard };
	return guard;
}

/** What is wrong with a guard. A misspelled word in it must not leave the action with less of one than was meant. */
function guardFault(guard) {
	if (!isObject(guard)) return "it must be a reason, a function, or { why, blocked, after, check }";
	const other = (object, known) => Object.keys(object).find((key) => !known.includes(key));
	const strange = other(guard, ["why", "blocked", "after", "check"]);
	if (strange) return `it knows no "${strange}", only why, blocked, after and check`;
	if (typeof guard.why !== "string" || !guard.why.trim()) return "why, the reason, is missing";
	if (guard.check !== undefined && typeof guard.check !== "function") return "check must be a function";
	if (guard.blocked !== undefined && typeof guard.blocked !== "boolean") return "blocked must be true or false";
	const after = guard.after ?? [];
	if (!Array.isArray(after)) return "after must be a list of { action, same, minutes }";
	for (const step of after) {
		if (!isObject(step) || typeof step.action !== "string" || !step.action) return "each step in after needs an action";
		const extra = other(step, ["action", "same", "minutes"]);
		if (extra) return `a step knows no "${extra}", only action, same and minutes`;
		if (step.same !== undefined && !(Array.isArray(step.same) && step.same.every((name) => typeof name === "string")))
			return "same must be a list of names of arguments";
		if (step.minutes !== undefined && !(step.minutes > 0)) return "minutes must be a number above 0";
	}
	return guard.blocked || after.length || guard.check ? "" : "it needs blocked: true, steps in after, or a check";
}

function describe(action) {
	if (!isObject(action)) return { name: String(action), about: "", input: {}, fault: "it is no object" };
	const guard = wholeGuard(action);
	const faults = [
		!/^[a-z][a-z0-9_]{0,63}$/.test(action.name) && "its name must be lower_snake_case",
		typeof action.run !== "function" && "run(args, ctx) is missing",
		action.kind !== undefined && !["read", "write", "destructive"].includes(action.kind)
			&& "kind must be read, write or destructive",
		guard !== undefined && guardFault(guard) && `its guard is wrong: ${guardFault(guard)}`,
	].filter(Boolean);
	const { when, returns, watch, example } = isObject(action.guide) ? action.guide : {};
	const line = (value) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 4000) : undefined);
	return {
		name: String(action.name), about: line(action.description) ?? "", kind: action.kind,
		input: isObject(action.input) ? action.input : {},
		guide: { when: line(when), returns: line(returns), watch: line(watch), example: isObject(example) ? example : undefined },
		guard: faults.length || !guard ? undefined : {
			why: line(guard.why), blocked: guard.blocked || undefined, after: guard.after, check: guard.check ? true : undefined,
		},
		seconds: action.timeoutSeconds > 0 ? action.timeoutSeconds : undefined, fault: faults.join("; ") || undefined,
	};
}

const waiting = new Map();
const given = new Set(); // The secrets that this call had in its hands.
async function secret(op, name, value) {
	const id = waiting.size + 1;
	const had = await new Promise((done, fail) => {
		waiting.set(id, { done, fail });
		void send({ type: "secret", id, op, name: String(name), value });
	});
	given.add(had);
	return had;
}

/** Whether a secret stands in a text: as it is, as in JSON, in an address or in base64. Short ones as in `hider`. */
function holdsSecret(text) {
	const all = [text, ...(text.match(/[\w+/-]{6,}/g) ?? []).map((part) => Buffer.from(part, "base64").toString())];
	return [...given].filter((one) => one.length >= 4).some((one) =>
		[one, JSON.stringify(one).slice(1, -1), encodeURIComponent(one)].some((form) => all.some((where) => {
			if (one.length >= 8) return where.includes(form);
			return where.split(form).some((before, at, parts) =>
				at < parts.length - 1 && !/[\p{L}\p{N}_]$/u.test(before) && !/^[\p{L}\p{N}_]/u.test(parts[at + 1]));
		})));
}

function context({ connector, data }) {
	const file = join(data, "settings.json");
	const all = () => {
		try {
			return JSON.parse(readFileSync(file, "utf8"));
		} catch {
			return {};
		}
	};
	mkdirSync(data, { recursive: true });
	return {
		connector, dataDir: data, log, fetch: (url, init) => fetch(url, init),
		settings: {
			all, get: (name, other) => all()[name] ?? other,
			set: (name, value) => {
				if (holdsSecret(JSON.stringify({ [name]: value })))
					throw new Error(`The setting wasn't kept: a secret stands in it, and settings are plain text in a file. Keep it with `
						+ "ctx.secrets.set.");
				writeFileSync(file, `${JSON.stringify({ ...all(), [name]: value }, null, "\t")}\n`);
			},
		},
		secrets: {
			get: (name, why) => secret("get", name, why && String(why)), set: (name, value) => secret("set", name, String(value)),
		},
	};
}

/** Why the guard's own check refuses. Only `true` lets the action run: nothing, false or an error doesn't. */
async function refusal(action, args, ctx) {
	const guard = wholeGuard(action);
	if (!guard?.check) return "";
	try {
		const answer = await guard.check(structuredClone(args), ctx);
		return answer === true ? "" : typeof answer === "string" && answer.trim() ? answer.trim() : guard.why;
	} catch (error) {
		return `Its check failed: ${words(error)}`;
	}
}

/** Refuses code that the tests don't count for: Arbor only sees a change of the files in the connector's folder (`filesOf`). */
function look(url, root) {
	if (!url.startsWith("file:")) return;
	const file = realpathSync(fileURLToPath(url));
	const parts = relative(root, file).split(/[\\/]/);
	if (isAbsolute(relative(root, file)) || parts.length > 7 || parts.some((part) => ["..", "node_modules", ".git"].includes(part)))
		throw new Error(`${file} isn't loaded: nobody would notice when it changes after the tests. Code belongs in the connector's own `
			+ "folder, not in node_modules and at most six folders deep.");
}

function onlyOwn(root) {
	if (Module.registerHooks) {
		return void Module.registerHooks({
			resolve(name, from, next) {
				const found = next(name, from);
				look(found.url, root);
				return found;
			},
		});
	}
	// Node before 22.15 and 23.5: `import` and `require` each in its own way.
	Module.register(`data:text/javascript,${encodeURIComponent(`import { realpathSync } from "node:fs";
		import { isAbsolute, relative } from "node:path"; import { fileURLToPath } from "node:url";
		${look}
		export async function resolve(name, from, next) {
			const found = await next(name, from);
			look(found.url, ${JSON.stringify(root)});
			return found;
		}`)}`);
	const find = Module._resolveFilename;
	Module._resolveFilename = function (...asked) {
		const found = find.apply(this, asked);
		if (isAbsolute(found)) look(pathToFileURL(found).href, root);
		return found;
	};
}

async function handle(request) {
	onlyOwn(realpathSync(dirname(request.file)));
	const loaded = await import(pathToFileURL(request.file).href);
	const actions = loaded.actions ?? loaded.default?.actions ?? loaded.default;
	if (!Array.isArray(actions))
		throw new Error("actions.mjs must export `actions`, a list of { name, description, kind, input, guide, run }.");
	if (request.op === "describe") return { type: "result", value: actions.map(describe) };
	const action = actions.find((one) => one?.name === request.action);
	const ctx = context(request);
	const refused = await refusal(action, request.args, ctx);
	if (refused) return { type: "refused", text: refused };
	return { type: "result", value: (await action.run(request.args, ctx)) ?? null };
}

process.on("message", async (message) => {
	const waits = waiting.get(message.id);
	if (waits) return message.error ? waits.fail(new Error(message.error)) : waits.done(message.value);
	const answer = await handle(message).catch((error) => ({
		type: "error",
		text: error instanceof Error ? `${error.name}: ${error.message}\n${String(error.stack).split("\n").slice(1, 6).join("\n")}`
			: String(error),
	}));
	await send(answer).catch(() => {});
	process.exit(0);
});
void send({ type: "ready" });
