/** MCP servers: programs and sites that lend their tools. Each opens to its tools and what can be done with it. */

import type { McpServer } from "../../api";
import { Plus } from "../../view/icons";
import { Button } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { Field, Switch } from "../parts/field";
import { Mark, type MarkState } from "../parts/mark";
import { List, Row } from "../parts/row";
import { Sure } from "../parts/sheet";
import { formOf, useKept } from "../kept";
import { arbor, run, useAsked } from "../program";
import { many } from "../say";
import { useId, useState } from "../view";

const MARKS: Record<McpServer["state"], MarkState | null> = { off: null, starting: "working", ready: "done", failed: "failed", signIn: "waits" };

export function McpServers() {
	const [servers] = useAsked(() => arbor.mcp.list(), [], "mcp");
	const [open, setOpen] = useState("");
	const [form, setForm] = useState<McpServer | "new" | null>(null);
	const about = ({ state, problem, tools, on }: McpServer) =>
		!on ? "Off" : state === "failed" ? problem : state === "signIn" ? "Wants you to sign in" : state === "starting" ? "Starts" : many(tools.length, "tool");
	return (
		<>
			<div className="title-line">
				<p className="quiet">Programs on this computer, or sites, that lend their tools to every session.</p>
				<Button icon={<Plus size={16} />} onPress={() => setForm("new")}>Add one</Button>
			</div>
			<List label="MCP servers">
				{servers?.map((server) => {
					const { name, state, on } = server;
					const mark = MARKS[state];
					return [
						<Row
							key={name} title={name} detail={about(server)} lead={mark && <Mark state={mark} />} on={open === name} onPress={() => setOpen(open === name ? "" : name)}
							end={<Switch label={`${name}: on`} on={on} onChange={(next) => void run(arbor.mcp.setOn(name, next))} />}
						/>,
						open === name && <Opened key={`${name} opened`} server={server} onEdit={() => setForm(server)} />,
					];
				})}
			</List>
			{servers?.length === 0 && <p className="quiet">None yet. What a server's own page gives to paste can be pasted here.</p>}
			{form && <ServerForm server={form === "new" ? null : form} onClose={() => setForm(null)} onSaved={(name) => (setForm(null), setOpen(name))} />}
		</>
	);
}

function Opened({ server: { name, state, on, tools }, onEdit }: { server: McpServer; onEdit: () => void }) {
	const [log, setLog] = useState<string | null>(null);
	const [removing, setRemoving] = useState(false);
	return (
		<div className="opened-row">
			<div className="buttons">
				{state === "signIn" && <Button kind="go" onPress={() => void run(arbor.mcp.signIn(name))}>Sign in</Button>}
				<Button onPress={onEdit}>Change</Button>
				{on && <Button onPress={() => void run(arbor.mcp.restart(name))}>Start again</Button>}
				<Button onPress={() => (log === null ? void run(arbor.mcp.log(name).then(setLog)) : setLog(null))}>{log === null ? "Show its log" : "Hide its log"}</Button>
				<Button kind="risky" onPress={() => setRemoving(true)}>Remove</Button>
			</div>
			{log !== null && <pre className="output">{log || "It has said nothing yet."}</pre>}
			{tools.length > 0 && (
				<table className="table">
					<thead><tr><th>Tool</th><th>Asks before</th></tr></thead>
					<tbody>
						{tools.map((tool) => (
							<tr key={tool.name}>
								<td>
									<b className="mono">{tool.name}</b>
									{tool.destroys && <span className="less"> can destroy</span>}
									<div className="quiet">{tool.about}</div>
								</td>
								<td><Switch label={`${tool.name}: asks before`} on={tool.asks} onChange={(asks) => void run(arbor.mcp.setAsks(name, tool.name, asks))} /></td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			{removing && (
				<Sure title={`Remove “${name}”?`} does="Remove" onClose={() => setRemoving(false)} onYes={() => void run(arbor.mcp.remove(name))}>
					Its secrets go from the vault. The program itself stays on the computer.
				</Sure>
			)}
		</div>
	);
}

type Config = Record<string, unknown>;
const isObject = (value: unknown): value is Config => typeof value === "object" && value !== null && !Array.isArray(value);

/** `node "my tools.mjs" --all` in its words. What is in quotes stays together. */
export const wordsOf = (line: string): string[] => [...line.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g)].map(([word]) => word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));
const quoted = (word: string) => (/[\s"']|^$/.test(word) ? (word.includes('"') ? `'${word}'` : `"${word}"`) : word);
export const lineOf = ({ command, args, url }: Config): string =>
	command ? [command, ...(Array.isArray(args) ? args : [])].map((word) => quoted(String(word))).join(" ") : String(url ?? "");
const pairsOf = (value: unknown) => (isObject(value) ? Object.entries(value).map(([name, one]) => `${name}=${one}`).join("\n") : "");

/** The entry that a form's fields make. What it had besides them stays. */
export function configOf(line: string, pairs: string, before: Config): Config {
	const { command: _command, args: _args, env: _env, url: _url, headers: _headers, ...rest } = before;
	const named = Object.fromEntries(
		pairs.split("\n").filter((each) => each.trim()).map((each) => {
			const [, name, value] = /^\s*([^=:\s]+)\s*[=:]\s?(.*)$/.exec(each) ?? [];
			if (!name) throw new Error(`"${each.trim()}" has no name: write NAME=value.`);
			return [name, value.trim()];
		}),
	);
	const some = Object.keys(named).length > 0;
	if (/^https?:\/\//i.test(line.trim())) return { ...rest, url: line.trim(), ...(some && { headers: named }) };
	const [command = "", ...args] = wordsOf(line);
	return { ...rest, command, args, ...(some && { env: named }) };
}

/** An entry from elsewhere without its lists of tools that run unasked: that is said here, tool by tool. `trusts`: it had some. */
function entryOf(name: string, { autoApprove, alwaysAllow, ...config }: Config) {
	return { name, config, trusts: [autoApprove, alwaysAllow].some((list) => (Array.isArray(list) ? list.length > 0 : Boolean(list))) };
}

/** What a server's page gives to paste: `{"mcpServers": {"name": {...}}}`, or only a part of it. Null: it is something else. */
export function pasted(text: string): ReturnType<typeof entryOf> | null {
	try {
		const all = JSON.parse(/^\s*"/.test(text) ? `{${text.trim().replace(/,$/, "")}}` : text);
		const inside = isObject(all) ? (all.mcpServers ?? all.servers ?? all) : null;
		if (!isObject(inside)) return null;
		if (typeof inside.command === "string" || typeof inside.url === "string") return entryOf("", inside);
		const [first] = Object.entries(inside);
		return first && isObject(first[1]) ? entryOf(first[0], first[1]) : null;
	} catch {
		return null;
	}
}

interface Typed { name: string; line: string; names: string[]; rest: Config }
/** What of the form may be kept: no value that stands beside a name, and nothing else that looks as if a secret were in it. */
export function keepable(name: string, line: string, pairs: string, before: Config): Typed {
	const { command: _command, args: _args, env: _env, url: _url, headers: _headers, ...rest } = before;
	const names = pairs.split("\n").map((each) => /^\s*([^=:\s]+)\s*[=:]/.exec(each)?.[1] ?? "").filter(Boolean);
	const risky = /key|token|secret|passw|auth|bearer|:\/\/[^/]*@|[\w-]{32}/i;
	// Half of an entry that is still being pasted can have anything in it.
	return /^\s*["{]/.test(line) || risky.test(line) || risky.test(JSON.stringify(rest)) ? { name, line: "", names: [], rest: {} } : { name, line, names, rest };
}

function ServerForm({ server, onClose, onSaved }: { server: McpServer | null; onClose: () => void; onSaved: (name: string) => void }) {
	const key = `server ${server?.name ?? ""}`;
	const [kept] = useState(() => formOf<Typed>(key));
	const [before, setBefore] = useState<Config>(kept?.line ? kept.rest : (server?.config ?? {}));
	const [name, setName] = useState(kept?.name || (server?.name ?? ""));
	const [line, setLine] = useState(kept?.line || lineOf(before));
	const [pairs, setPairs] = useState(() => {
		const usual = pairsOf(server?.config.env ?? server?.config.headers);
		return kept?.line ? kept.names.map((one) => usual.split("\n").find((each) => each.startsWith(`${one}=`)) ?? `${one}=`).join("\n") : usual;
	});
	useKept(key, keepable(name, line, pairs, before));
	const [problem, setProblem] = useState("");
	const [trusts, setTrusts] = useState(false);
	const id = useId();
	const site = /^https?:/i.test(line.trim());
	const typed = (text: string) => {
		const found = pasted(text);
		if (!found) return setLine(text);
		setBefore(found.config);
		setTrusts(found.trusts);
		setName(name || found.name);
		setLine(lineOf(found.config));
		setPairs(pairsOf(found.config.env ?? found.config.headers));
	};
	const save = async () => {
		try {
			await arbor.mcp.save(name.trim(), configOf(line, pairs, before), server?.name ?? null);
			onSaved(name.trim());
		} catch (error) {
			setProblem(error instanceof Error ? error.message : String(error));
		}
	};
	return (
		<Dialog
			title={server ? server.name : "Add an MCP server"} onClose={onClose}
			foot={<>
				<Button kind="plain" keys="Esc" onPress={onClose}>Cancel</Button>
				<Button kind="go" disabled={!name.trim() || !line.trim()} onPress={() => void save()}>Save</Button>
			</>}
		>
			<div className="form">
				<div>
					<label htmlFor={`${id}-line`}>Command or address</label>
					<Field id={`${id}-line`} value={line} onChange={typed} mono lines={2} placeholder="npx some-server, or https://…" />
					<p className="quiet">Or paste what the server's page gives: the other fields fill themselves.</p>
					{trusts && <p role="status">This text wanted tools to run without asking. That was left out: each one asks, until you switch it off here.</p>}
				</div>
				<div><label htmlFor={`${id}-name`}>Name</label><Field id={`${id}-name`} value={name} onChange={setName} /></div>
				<div>
					<label htmlFor={`${id}-pairs`}>{site ? "Headers" : "Environment"}</label>
					<Field id={`${id}-pairs`} value={pairs} onChange={setPairs} mono lines={2} placeholder="NAME=value, one on a line" />
					<p className="quiet">Keys and passwords go into the vault when you save, as far as Arbor can tell them by their names. Anything else stays in the file mcp.json as you type it.</p>
					{kept && kept.names.length > 0 && <p role="status">The page was loaded again meanwhile. What you had typed behind the names wasn't kept: look at each one.</p>}
				</div>
				{problem && <p className="field-wrong" role="alert">{problem}</p>}
			</div>
		</Dialog>
	);
}
