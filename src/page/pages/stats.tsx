/** What the models had to read and wrote, in one session or in all of them. */

import type { Total } from "../../api";
import { nameOfRef } from "../models";
import { Bars } from "../parts/bars";
import { Button } from "../parts/button";
import { Segments } from "../parts/field";
import { Sheet } from "../parts/sheet";
import { arbor, useAsked, useSession } from "../program";
import { lasted, many, money, short, speed } from "../say";
import { SessionLink } from "../session/items";
import { type Child, useState } from "../view";

type Sum = Omit<Total, "day" | "model">;

export function sum(all: Sum[]): Sum {
	const add = (of: (one: Sum) => number) => all.reduce((whole, one) => whole + of(one), 0);
	const priced = all.filter(({ cost }) => cost !== null);
	return {
		requests: add((one) => one.requests), prompt: add((one) => one.prompt), cached: add((one) => one.cached), written: add((one) => one.written), time: add((one) => one.time),
		cost: priced.length ? priced.reduce((whole, { cost }) => whole + (cost ?? 0), 0) : null,
	};
}

const share = ({ cached, prompt }: { cached: number; prompt: number }) => (prompt ? `${Math.round((100 * cached) / prompt)}%` : "");
const tipOf = (name: string, one: Sum) =>
	[name, many(one.requests, "request"), `Read ${short(one.prompt)}, ${share(one) || "0%"} of it cached`, `Wrote ${short(one.written)}`, one.cost !== null && money(one.cost)].filter(Boolean).join("\n");
const partsOf = ({ cached, prompt }: Sum): [number, number] => [cached, Math.max(0, prompt - cached)];

function Tiles({ of }: { of: Sum }) {
	const tiles: [string, string][] = [
		["Requests", of.requests.toLocaleString("en")], ["Tokens read", short(of.prompt)], ["Of them cached", share(of)], ["Tokens written", short(of.written)],
		["Time", lasted(of.time)], ["Cost", of.cost === null ? "" : money(of.cost)],
	];
	return <dl className="tiles">{tiles.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
}

const Table = ({ heads, children }: { heads: string[]; children?: Child }) => (
	<div className="wide-table"><table className="table numbers"><thead><tr>{heads.map((head) => <th key={head}>{head}</th>)}</tr></thead><tbody>{children}</tbody></table></div>
);

export function SessionStats({ id }: { id: string }) {
	const info = useSession(id);
	const [all] = useAsked(() => arbor.backend.stats(id), [id, info?.usage?.at]);
	const clock = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
	const [whole, setWhole] = useState(false);
	if (!all) return <div className="screen" />;
	const list = all.toReversed();
	return (
		<Sheet title="Requests and costs" about={<>Of <SessionLink id={id} />, without its sub sessions.</>}>
			{!all.length ? <p className="quiet">Nothing was asked of a model here yet.</p> : (
				<>
					<Tiles of={sum(all.map((one) => ({ ...one, requests: 1 })))} />
					<Bars
						label={all.length > 60 ? "Tokens read, the last 60 requests" : "Tokens read by each request"} names={["Cached", "New"]}
						bars={all.slice(-60).map((one) => ({ name: clock(one.at), parts: partsOf({ ...one, requests: 1 }), tip: tipOf(clock(one.at), { ...one, requests: 1 }) }))}
					/>
					<Table heads={["Sent", "Model", "Read", "Cached", "Written", "Reads", "Writes", "First piece", "Time", "Cost"]}>
						{(whole ? list : list.slice(0, 50)).map((one, index) => (
							<tr key={index}>
								<td>{clock(one.at)}</td><td><bdi>{one.model.model}</bdi></td><td>{short(one.prompt)}</td><td>{share(one)}</td><td>{short(one.written)}</td>
								<td>{one.readSpeed > 0 && speed(one.readSpeed)}</td><td>{one.writeSpeed > 0 && speed(one.writeSpeed)}</td><td>{lasted(one.firstPiece)}</td><td>{lasted(one.time)}</td><td>{one.cost !== null && money(one.cost)}</td>
							</tr>
						))}
					</Table>
					{!whole && list.length > 50 && <Button kind="plain" onPress={() => setWhole(true)}>Show all {list.length.toLocaleString("en")}</Button>}
				</>
			)}
		</Sheet>
	);
}

/** "2026-12-31", by this computer's clock, as in `Total.day`. */
export const dayOf = (at: Date): string => [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
/** The last days, today at the end. Also right where a day has 23 hours. */
export const daysUntil = (now: Date, count: number): Date[] => Array.from({ length: count }, (_, index) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - count + 1 + index));

export function AllStats() {
	const [length, setLength] = useState("30");
	const days = daysUntil(new Date(), Number(length));
	const [all] = useAsked(() => arbor.backend.totals(days[0].getTime()), [length]);
	const byModel = Map.groupBy(all ?? [], ({ model }) => nameOfRef(model));
	const models = [...byModel].map(([name, own]) => ({ name, model: own[0].model, ...sum(own) })).sort((a, b) => b.prompt - a.prompt);
	const said = (day: Date) => day.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
	return (
		<Sheet title="Use of models" end={<Segments label="How far back" value={length} onChange={setLength} options={["7", "30", "90"].map((value) => ({ value, label: `${value} days` }))} />}>
			{all?.length === 0 && <p className="quiet">No model was asked in these days.</p>}
			{all && all.length > 0 && (
				<>
					<Tiles of={sum(all)} />
					<Bars label="Tokens read each day" names={["Cached", "New"]} bars={days.map((day) => {
						const own = sum(all.filter((one) => one.day === dayOf(day)));
						return { name: said(day), parts: partsOf(own), tip: tipOf(said(day), own) };
					})} />
					<Table heads={["Model", "Requests", "Read", "Cached", "Written", "Time", "Cost"]}>
						{models.map((one) => (
							<tr key={one.name}>
								<td><bdi>{one.model.model}</bdi></td><td>{one.requests.toLocaleString("en")}</td><td>{short(one.prompt)}</td><td>{share(one)}</td><td>{short(one.written)}</td><td>{lasted(one.time)}</td><td>{one.cost !== null && money(one.cost)}</td>
							</tr>
						))}
					</Table>
				</>
			)}
		</Sheet>
	);
}
