/** Connectors: small programs that Arbor writes to reach a service. What each can do, and what it still needs. */

import type { Connector } from "../../api";
import { Button } from "../parts/button";
import { Switch } from "../parts/field";
import { Mark } from "../parts/mark";
import { List, Row } from "../parts/row";
import { Sheet } from "../parts/sheet";
import { arbor, run, useAsked } from "../program";
import { many } from "../say";
import { withCode } from "../session/items";
import { useState } from "../view";
import { SecretForm } from "./vault";

export function ConnectorsScreen() {
	const [list, again] = useAsked(() => arbor.connectors.list(), [], "connectors");
	const [open, setOpen] = useState("");
	const [secret, setSecret] = useState("");
	return (
		<Sheet title="Connectors" about="Small programs that reach a service for your sessions. Ask for a new one in any session.">
			<List label="Connectors">
				{list?.map((one) => [
					<Row
						key={one.name} title={one.name} detail={one.missing.length ? `Needs ${many(one.missing.length, "secret")}` : one.about} lead={one.on ? <Mark state={one.missing.length ? "waits" : "done"} /> : null}
						on={open === one.name} onPress={() => setOpen(open === one.name ? "" : one.name)}
						end={<Switch label={`${one.name}: on`} on={one.on} onChange={(on) => void run(arbor.connectors.setOn(one.name, on))} />}
					/>,
					open === one.name && <Opened key={`${one.name} opened`} one={one} onSecret={setSecret} />,
				])}
			</List>
			{list?.length === 0 && <p className="quiet">None yet. Say in a session what should be reached, and Arbor writes one.</p>}
			{secret && <SecretForm name={secret} onClose={() => (setSecret(""), again())} />}
		</Sheet>
	);
}

const KINDS: Record<Connector["actions"][number]["kind"], string> = { read: "Reads", write: "Changes", destructive: "Can destroy" };

const Opened = ({ one, onSecret }: { one: Connector; onSecret: (name: string) => void }) => (
	<div className="opened-row">
		{one.missing.length > 0 && <p>{one.about}</p>}
		<div className="buttons">
			{one.missing.map((name) => <Button key={name} onPress={() => onSecret(name)}>Fill in {name}</Button>)}
			<Button onPress={() => void run(arbor.shell.openFile(one.folder, null))}>Open its folder</Button>
		</div>
		{one.gaps.length > 0 && <ul className="quiet">{one.gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}
		{one.actions.length > 0 && (
			<table className="table">
				<thead><tr><th>Action</th><th>Kind</th></tr></thead>
				<tbody>
					{one.actions.map(({ name, about, kind, guard }) => (
						<tr key={name}>
							<td><b className="mono">{name}</b><div className="quiet">{about}</div>{guard && <div className="quiet">{withCode(guard)}</div>}</td>
							<td className={kind === "destructive" ? "less" : "quiet"}>{KINDS[kind]}</td>
						</tr>
					))}
				</tbody>
			</table>
		)}
	</div>
);
