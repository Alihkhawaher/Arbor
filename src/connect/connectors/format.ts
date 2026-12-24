/** What a connector's folder holds, and what it lacks by the rules in BUILD.md. */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Fields, isFields, say, textOf } from "../util";

export type Kind = "read" | "write" | "destructive";
export const KINDS: Kind[] = ["read", "write", "destructive"];

export interface Step { action: string; same?: string[]; minutes?: number }
export interface Guard { why: string; blocked?: boolean; after?: Step[]; check?: boolean }

/** An action as the connector's own code describes it. */
export interface Action {
	name: string; about: string; kind: Kind; input: Fields;
	guide: { when?: string; returns?: string; watch?: string; example?: Fields };
	guard?: Guard;
	seconds?: number;
	fault?: string; // Why it can't be called.
	byName?: boolean; // Its author says that it only reads, and its name that it doesn't.
}

export interface Manifest {
	title: string; summary: string; rules: string[]; kinds: Record<string, unknown>; default: unknown; fault: string;
}

const isKind = (value: unknown): value is Kind => KINDS.includes(value as Kind);

export function readText(...path: string[]): string {
	try {
		return readFileSync(join(...path), "utf8").trim();
	} catch {
		return "";
	}
}

export function manifestOf(folder: string): Manifest {
	let read: Fields = {};
	let fault = "";
	try {
		if (existsSync(join(folder, "connector.json"))) {
			const value: unknown = JSON.parse(readFileSync(join(folder, "connector.json"), "utf8"));
			if (!isFields(value)) throw new Error("it must hold an object");
			read = value;
		}
	} catch (error) {
		fault = `connector.json: ${say(error)}`;
	}
	const kinds = isFields(read.kinds) ? read.kinds : {};
	const wrong = Object.entries({ ...kinds, default: read.default ?? "read" }).find(([, kind]) => !isKind(kind));
	if (wrong) fault ||= `connector.json: the kind of ${wrong[0]} must be read, write or destructive`;
	return {
		title: textOf(read.title).trim(), summary: textOf(read.summary).trim(), kinds, default: read.default, fault,
		rules: (Array.isArray(read.rules) ? read.rules : []).map((rule) => textOf(rule).trim()).filter(Boolean),
	};
}

/** Words in a name that tell what an action does. */
const WORDS: [Kind, Set<string>][] = ([
	[
		"destructive",
		"delete remove destroy drop purge wipe erase revoke cancel void kill terminate uninstall truncate unsubscribe ban block "
			+ "trash clear overwrite",
	],
	["write", "create add insert new update edit set put patch post send reply forward write save upload move rename copy archive "
		+ "start stop restart run exec execute trigger enable disable install deploy publish approve assign share sync import "
		+ "apply mark open close login logout book pay order buy schedule "
		+ "invite merge push commit submit register subscribe reset rotate grant notify call play print download"],
	["read", "get list read search find fetch lookup look show view describe check status query count inspect preview ping "
		+ "resolve info stats history health "
		+ "validate verify compare diff calculate compute parse format time now whois summary report measure convert translate"],
] as [Kind, string][]).map(([kind, words]) => [kind, new Set(words.split(" "))]);

/** What an action does: the user's or the author's word in `kinds`, else the stricter of what it says and what its name says. */
export function kindOf(manifest: Manifest, name: string, said: unknown): Kind {
	const fixed = Object.hasOwn(manifest.kinds, name) ? manifest.kinds[name] : undefined;
	if (isKind(fixed)) return fixed;
	const words = name.split("_");
	const named = WORDS.find(([, known]) => words.some((word) => known.has(word)))?.[0];
	const both = [said, named].filter(isKind);
	if (!both.length) return isKind(manifest.default) ? manifest.default : "write";
	return KINDS[Math.max(...both.map((kind) => KINDS.indexOf(kind)))];
}

/** What is wrong with the arguments of a call, by the first level of their schema; empty when they fit. */
export function argumentFault(input: Fields, args: Fields): string {
	const properties = isFields(input.properties) ? input.properties : {};
	const missing = (
		Array.isArray(input.required) ? input.required.map(String) : []
	).filter((name) => args[name] === undefined || args[name] === null);
	if (missing.length) return `missing: ${missing.join(", ")}`;
	for (const [name, value] of Object.entries(args)) {
		const about = properties[name];
		if (!isFields(about)) {
			// Unless its schema allows for more: a misspelled argument would go unnoticed.
			if (!input.additionalProperties) return `there is no argument "${name}"`;
			continue;
		}
		const type = value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
		const wanted = [about.type ?? type].flat();
		if (!wanted.includes(type) && !(type === "integer" && wanted.includes("number")))
			return `${name} must be ${wanted.join(" or ")}`;
		if (Array.isArray(about.enum) && !about.enum.includes(value))
			return `${name} must be one of ${about.enum.map((one) => JSON.stringify(one)).join(", ")}`;
	}
	return "";
}

export function testFiles(folder: string): string[] {
	try {
		return readdirSync(join(folder, "tests")).filter((file) => /\.test\.m?js$/.test(file)).map((file) => join("tests", file));
	} catch {
		return [];
	}
}

/** Names of secrets that its code asks for, as far as they stand in it. */
export function secretsIn(folder: string): string[] {
	const code = readText(folder, "actions.mjs");
	return [...new Set([...code.matchAll(/secrets\.get\(\s*["'`]([A-Za-z0-9._/-]+)["'`]/g)].map(([, name]) => name))];
}

/** What it lacks by the rules in BUILD.md, by their numbers. */
export function gapsOf(folder: string, manifest: Manifest, actions: Action[], said: Record<string, unknown>): string[] {
	const gaps: string[] = [];
	if (!manifest.title || !manifest.summary) gaps.push("S1 connector.json: a title and a summary");
	if (!readText(folder, "GUIDE.md")) gaps.push("S2 GUIDE.md: how to use the connector");
	const tests = testFiles(folder).map((file) => readText(folder, file)).join("\n");
	for (const action of actions) {
		const lacks = (rule: string, what: string) => gaps.push(`${rule} ${action.name}: ${what}`);
		if (action.fault) {
			lacks("It can't be called,", action.fault);
			continue;
		}
		const properties = isFields(action.input.properties) ? action.input.properties : {};
		const { when, returns, watch, example } = action.guide;
		if (action.about.length < 15) lacks("S3", "a description that says what it does");
		if (!said[action.name] && !manifest.kinds[action.name]) lacks("S4", "its kind");
		const bare = Object.keys(properties).filter((name) => !isFields(properties[name]) || !properties[name].description);
		if (bare.length) lacks("S5", `a description of ${bare.join(", ")}`);
		const missing = [
			!when && "when", !returns && "returns", !example && "example", !watch && action.kind !== "read" && "watch",
		].filter(Boolean);
		if (missing.length) lacks("S6", `in its guide: ${missing.join(", ")}`);
		const misfit = example && argumentFault(action.input, example);
		if (misfit) lacks("S6", `an example that fits its input (${misfit})`);
		if (!new RegExp(`\\b${action.name}\\b`).test(tests)) lacks("S7", "a test in tests/");
		if (!action.guard && action.kind === "destructive")
			lacks("S8", "a guard: blocked, steps that must come first, or a check, and why");
		if (action.guard?.check && !/\bguard\b/.test(tests)) lacks("S8", "a test of its guard's check");
		for (const step of action.guard?.after ?? []) {
			// A step of another connector shows only when it is called.
			const other = actions.find((one) => one.name === step.action);
			if (!step.action.includes(".") && (!other || other === action))
				lacks("S8", `a step that is there: ${step.action} isn't another action here`);
			const has = (one: Action, name: string) => isFields(one.input.properties) && name in one.input.properties;
			const strange = (step.same ?? []).filter((name) => !has(action, name) || (other && !has(other, name)));
			if (strange.length) lacks("S8", `${strange.join(", ")} in the input of both actions, as its step names it`);
		}
	}
	return gaps;
}
