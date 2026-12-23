/** The vault: which secrets there are and who used them. A value is seen only when one asks for it here. */

import { Copy, Eye, Pencil, Plus, Trash2 } from "../../view/icons";
import { Button, IconButton } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { Field } from "../parts/field";
import { Row, List } from "../parts/row";
import { Sheet, Sure } from "../parts/sheet";
import { arbor, run, say, useAsked } from "../program";
import { ago, since } from "../say";
import { SessionLink } from "../session/items";
import { useEffect, useId, useState } from "../view";

type Secret = Awaited<ReturnType<typeof arbor.vault.list>>[number];
type Used = Awaited<ReturnType<typeof arbor.vault.log>>;

export function VaultScreen() {
	const [list, again] = useAsked(() => arbor.vault.list(), [], "vault");
	const [open, setOpen] = useState<{ what: "add" | "change" | "remove"; secret?: Secret } | null>(null);
	const [seen, setSeen] = useState<{ name: string; value: string } | null>(null);
	const [looked, setLooked] = useState(0);
	const [lies] = useAsked(() => arbor.vault.openKey());
	const close = () => setOpen(null);
	const reveal = async (name: string) => {
		setSeen({ name, value: await arbor.vault.reveal(name) });
		setLooked((times) => times + 1);
		again();
	};
	return (
		<Sheet title="Vault" about={`Keys and passwords${lies ? "" : ", locked to your user on this computer"}. A model sees their names, never their values.`} end={<Button icon={<Plus size={16} />} onPress={() => setOpen({ what: "add" })}>Add one</Button>}>
			{lies && (
				<p className="careful" role="note">
					This system keeps no keys, so the vault's own key lies open in <span className="mono">{lies}</span>. Whoever can read that file can read the secrets.
				</p>
			)}
			<List label="Secrets">
				{list?.map((secret) => {
					const { name, label, changed, used } = secret;
					return (
						<Row
							key={name} title={label || name} detail={label ? <span className="mono">{name}</span> : undefined} end={used ? `used ${since(used)}` : `from ${since(changed)}`}
							acts={<>
								<IconButton icon={<Eye size={16} />} label="Show it" onPress={() => void run(reveal(name))} />
								<IconButton icon={<Pencil size={16} />} label="Change it" onPress={() => setOpen({ what: "change", secret })} />
								<IconButton icon={<Trash2 size={16} />} label="Remove it" onPress={() => setOpen({ what: "remove", secret })} />
							</>}
							onPress={() => setOpen({ what: "change", secret })}
						/>
					);
				})}
			</List>
			{list?.length === 0 && <p className="quiet">None yet. The keys of providers and MCP servers come here by themselves.</p>}
			<Log looked={looked} />
			{(open?.what === "add" || open?.what === "change") && <SecretForm name={open.secret?.name} label={open.secret?.label} onClose={close} />}
			{open?.what === "remove" && open.secret && (
				<Sure title={`Remove “${open.secret.label || open.secret.name}”?`} does="Remove" onClose={close} onYes={() => void run(arbor.vault.remove(open.secret?.name ?? ""))}>What uses it will ask for it again. It can't be brought back.</Sure>
			)}
			{seen && (
				<Dialog title={seen.name} onClose={() => setSeen(null)} foot={<Button keys="Esc" onPress={() => setSeen(null)}>Close</Button>}>
					<div className="title-line">
						<code className="mono">{seen.value}</code>
						<IconButton icon={<Copy size={16} />} label="Copy" onPress={() => void run(navigator.clipboard.writeText(seen.value))} />
					</div>
				</Dialog>
			)}
		</Sheet>
	);
}

/** Puts a secret in, or another value into one that is there. */
export function SecretForm({ name: known, label: was = "", onClose }: { name?: string; label?: string; onClose: () => void }) {
	const [name, setName] = useState(known ?? "");
	const [label, setLabel] = useState(was);
	const [value, setValue] = useState("");
	const id = useId();
	const save = () => name.trim() && value && void run(arbor.vault.set(name.trim(), value, label.trim()).then(onClose));
	return (
		<Dialog
			title={known ? `Change ${known}` : "Add a secret"} onClose={onClose}
			foot={<>
				<Button kind="plain" keys="Esc" onPress={onClose}>Cancel</Button>
				<Button kind="go" disabled={!name.trim() || !value} onPress={save}>Save</Button>
			</>}
		>
			<div className="form">
				{!known && <div><label htmlFor={`${id}-name`}>Name</label><Field id={`${id}-name`} value={name} onChange={setName} mono placeholder="mail/password" /></div>}
				<div><label htmlFor={`${id}-value`}>Value</label><Field id={`${id}-value`} value={value} onChange={setValue} secret onEnter={save} /></div>
				<div><label htmlFor={`${id}-label`}>What it is for</label><Field id={`${id}-label`} value={label} onChange={setLabel} onEnter={save} /></div>
			</div>
		</Dialog>
	);
}

/** Who had what, the newest first. */
function Log({ looked }: { looked: number }) {
	const [log, setLog] = useState<Used>([]);
	const [more, setMore] = useState(true);
	const read = (before: number | null) =>
		arbor.vault.log(before).then((next) => (setLog((all) => (before === null ? next : [...all, ...next])), setMore(next.length > 0)), say);
	useEffect(() => void read(null), [looked]);
	return (
		<section aria-label="Its log">
			<h2>Who used them</h2>
			{log.length === 0 && <p className="quiet">Nobody yet.</p>}
			{log.map(({ at, name, did, who, session }, index) => (
				<div className="line-row" key={index}>
					<span className="cut"><bdi>{who}</bdi> {did} <span className="mono">{name}</span>{session && <> for <SessionLink id={session} /></>}</span>
					<span className="number end">{ago(at)}</span>
				</div>
			))}
			{more && log.length > 0 && <Button kind="plain" onPress={() => void read(log.at(-1)?.at ?? null)}>Older ones</Button>}
		</section>
	);
}
