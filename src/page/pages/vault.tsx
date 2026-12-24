/** The vault: which secrets there are and who used them. A value is seen only when one asks for it here. */

import { Copy, Eye, Pencil, Plus, Trash2 } from "../../view/icons";
import { Button, IconButton } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { Field } from "../parts/field";
import { Row, List } from "../parts/row";
import { FormDialog, Sheet, Sure } from "../parts/sheet";
import { arbor, notice, run, say, useAsked } from "../program";
import { ago, since } from "../say";
import { SessionLink } from "../session/items";
import { useEffect, useId, useState } from "../view";

type Secret = Awaited<ReturnType<typeof arbor.vault.list>>[number];
type Used = Awaited<ReturnType<typeof arbor.vault.log>>;

/** So long a value is seen, and so long a copied one stays in the clipboard. */
const SEEN = 30_000;
const COPIED = 60_000;

/** Copies a secret, and takes it away again after a minute if nothing else was copied since. Gives what the user should know. */
async function copySecret({ name, value }: { name: string; value: string }): Promise<string> {
	await navigator.clipboard.writeText(value);
	const query = navigator.permissions?.query({ name: "clipboard-read" as PermissionName }).catch(() => null);
	if ((await query)?.state !== "granted") return "Copied. It stays in the clipboard until something else is copied: this page may not look there.";
	setTimeout(async () => {
		// Only the page that has the keyboard may look.
		if (!document.hasFocus()) await new Promise((back) => addEventListener("focus", back, { once: true }));
		try {
			if ((await navigator.clipboard.readText()) === value) await navigator.clipboard.writeText("");
		} catch {
			notice.set({ text: `“${name}” may still be in the clipboard. It stays there until something else is copied.`, bad: true });
		}
	}, COPIED);
	return "Copied. It is taken out of the clipboard after a minute, or when you come back here after that, as long as this page is open.";
}

export function VaultScreen() {
	const [list, again] = useAsked(() => arbor.vault.list(), [], "vault");
	const [open, setOpen] = useState<{ what: "add" | "change" | "remove"; secret?: Secret } | null>(null);
	const [seen, setSeen] = useState<{ name: string; value: string } | null>(null);
	const [looked, setLooked] = useState(0);
	const [lies] = useAsked(() => arbor.vault.openKey());
	const [copied, setCopied] = useState("");
	const close = () => setOpen(null);
	useEffect(() => {
		setCopied("");
		if (!seen) return;
		const hide = () => setSeen(null);
		const away = () => document.hidden && hide();
		away();
		const timer = setTimeout(hide, SEEN);
		addEventListener("visibilitychange", away);
		return () => (clearTimeout(timer), removeEventListener("visibilitychange", away));
	}, [seen]);
	const reveal = async (name: string) => {
		setSeen({ name, value: await arbor.vault.reveal(name, "value") });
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
					const { name, label, about, changed, used } = secret;
					return (
						<Row
							key={name} title={label} detail={about && <span className="mono">{about}</span>} end={used ? `used ${since(used)}` : `saved ${since(changed)}`}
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
			{(open?.what === "add" || open?.what === "change") && <SecretForm entry={open.secret} onClose={close} />}
			{open?.what === "remove" && open.secret && (
				<Sure title={`Remove “${open.secret.label}”?`} does="Remove" onClose={close} onYes={() => void run(arbor.vault.remove(open.secret?.name ?? ""))}>What uses it will ask for it again. It can't be brought back.</Sure>
			)}
			{seen && (
				<Dialog title={seen.name} onClose={() => setSeen(null)} foot={<Button keys="Esc" onPress={() => setSeen(null)}>Close</Button>}>
					<div className="title-line">
						<code className="mono">{seen.value}</code>
						<IconButton icon={<Copy size={16} />} label="Copy" onPress={() => void run(copySecret(seen).then(setCopied))} />
					</div>
					{copied && <p className="quiet" role="status">{copied}</p>}
				</Dialog>
			)}
		</Sheet>
	);
}

/** Puts a secret in, of this name or any, or another value into one that is there. */
export function SecretForm({ entry, name: known = entry?.name, onClose }: { entry?: Secret; name?: string; onClose: () => void }) {
	const was = entry && entry.label !== entry.name ? entry.label : "";
	const [name, setName] = useState(known ?? "");
	const [label, setLabel] = useState(was);
	const [value, setValue] = useState("");
	const id = useId();
	const save = () => name.trim() && value && void run((entry
		? arbor.vault.change(entry.name, { label: label.trim(), fields: { value } }) : arbor.vault.add({ name: name.trim(), label: label.trim(), kind: "key", fields: { value } })).then(onClose));
	return (
		<FormDialog
			title={known ? `Change ${known}` : "Add a secret"} onClose={onClose} changed={name !== (known ?? "") || label !== was || value !== ""}
			go={<Button kind="go" disabled={!name.trim() || !value} onPress={save}>Save</Button>}
		>
			<div className="form">
				{!known && <div><label htmlFor={`${id}-name`}>Name</label><Field id={`${id}-name`} value={name} onChange={setName} mono placeholder="mail/password" /></div>}
				<div><label htmlFor={`${id}-value`}>Value</label><Field id={`${id}-value`} value={value} onChange={setValue} secret onEnter={save} /></div>
				<div><label htmlFor={`${id}-label`}>What it is for</label><Field id={`${id}-label`} value={label} onChange={setLabel} onEnter={save} /></div>
			</div>
		</FormDialog>
	);
}

/** The log's words that need others in a sentence. */
const DID: Record<string, string> = { shown: "looked at", missing: "looked for" };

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
					<span><bdi>{who[0]?.toUpperCase()}{who.slice(1)}</bdi> {DID[did] ?? did} <span className="mono">{name}</span>{did === "missing" && ", which isn't there"}{session && <> for <SessionLink id={session} /></>}</span>
					<span className="number end">{ago(at)}</span>
				</div>
			))}
			{more && log.length > 0 && <Button kind="plain" onPress={() => void read(log.at(-1)?.at ?? null)}>Older ones</Button>}
		</section>
	);
}
