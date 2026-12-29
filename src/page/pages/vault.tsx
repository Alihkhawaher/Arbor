/** The vault: sign-ins, cards, keys and notes, and who used them. A value is seen only when one asks for it here. */

import { SECRET_FIELDS, type SecretKind, type VaultEntry } from "../../api";
import { Copy, CreditCard, Eye, EyeOff, FileText, Globe, type Icon, Key, Pencil, Plus, RefreshCw, Search, Trash2 } from "../../view/icons";
import { Button, IconButton } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { Field, Segments, Switch } from "../parts/field";
import { Row, List } from "../parts/row";
import { FormDialog, Sheet, Sure } from "../parts/sheet";
import { arbor, notice, run, say, useAsked } from "../program";
import { ago, isSafe, since, siteOf } from "../say";
import { SessionLink } from "../session/items";
import { useEffect, useId, useState } from "../view";
import { Sync } from "./sync";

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

type Fields = Record<string, string>;
interface FieldLook { id: string; name: string; hint?: string; must?: boolean; mono?: boolean }
/** Each kind with its fields, in the order in which they are filled in. One-time codes come later. */
const KINDS: Record<SecretKind, { one: string; many: string; icon: Icon; fields: FieldLook[] }> = {
	login: { one: "Sign-in", many: "Sign-ins", icon: Globe, fields: [
		{ id: "site", name: "Site", hint: "shop.example", must: true, mono: true }, { id: "user", name: "User", hint: "Name or address", mono: true }, { id: "password", name: "Password", must: true },
	] },
	card: { one: "Card", many: "Cards", icon: CreditCard, fields: [
		{ id: "number", name: "Number", must: true }, { id: "holder", name: "Holder" }, { id: "until", name: "Valid until", hint: "08/29", mono: true }, { id: "code", name: "Code" },
	] },
	key: { one: "Key", many: "Keys", icon: Key, fields: [{ id: "value", name: "Value", must: true }] },
	note: { one: "Note", many: "Notes", icon: FileText, fields: [{ id: "text", name: "Text", must: true }] },
};
const isHidden = (kind: SecretKind, field: string) => (SECRET_FIELDS[kind].hidden as readonly string[]).includes(field);

/** What of it stands open, in a line. */
const openOf = ({ open: { site, user, holder, until, last4 }, about, ask }: VaultEntry): string =>
	[site?.replace(/^https:\/\//, ""), user, last4 && `•••• ${last4}`, holder, until && `until ${until}`, about, ask && "asks each time"].filter(Boolean).join(", ");

export function VaultScreen() {
	const [list] = useAsked(() => arbor.vault.list(), [], "vault");
	const [kind, setKind] = useState<SecretKind | "">("");
	const [words, setWords] = useState("");
	const [open, setOpen] = useState<{ what: "see" | "write" | "remove"; entry?: VaultEntry; seen?: Fields } | null>(null);
	const [looked, setLooked] = useState(0);
	const [lies] = useAsked(() => arbor.vault.openKey());
	const [sync] = useAsked(() => arbor.vaultSync.state(), [], "vault");
	const close = () => setOpen(null);
	const reveal: Reveal = async ({ name }, field) => {
		const value = await arbor.vault.reveal(name, field);
		setLooked((times) => times + 1);
		return value;
	};
	/** Nobody can go on with a note without its words. Of all others the value is typed anew. */
	const write = (entry: VaultEntry, seen: Fields = {}) =>
		entry.kind === "note" && !seen.text ? run(reveal(entry, "text").then((text) => setOpen({ what: "write", entry, seen: { text } }))) : setOpen({ what: "write", entry, seen });
	const searched = words.toLowerCase().split(/\s+/).filter(Boolean);
	const shown = list?.filter((entry) => {
		const all = `${entry.label} ${entry.name} ${openOf(entry)}`.toLowerCase();
		return (!kind || entry.kind === kind) && searched.every((word) => all.includes(word));
	});
	return (
		<Sheet
			title="Vault" about={`Sign-ins, cards, keys and notes${lies ? "" : ", locked to your user on this computer"}. A model sees their names, never what is in them.`}
			end={<>
				{sync?.can && <Button icon={<RefreshCw size={16} />} disabled={Boolean(sync.now)} onPress={() => void run(arbor.vaultSync.start())}>Sync</Button>}
				<Button icon={<Plus size={16} />} onPress={() => setOpen({ what: "write" })}>New</Button>
			</>}
		>
			{sync && <Sync {...sync} />}
			{lies && (
				<p className="careful" role="note">
					This system keeps no keys, so the vault's own key lies open in <span className="mono">{lies}</span>. Whoever can read that file can read the secrets.
				</p>
			)}
			<div className="look-for">
				<Field value={words} onChange={setWords} label="Search in the vault" placeholder="Search in the vault" icon={<Search size={16} />} />
				<Segments label="Kind" value={kind} onChange={setKind} options={[...Object.entries(KINDS).map(([value, { many }]) => ({ value: value as SecretKind | "", label: many })), { value: "", label: "All" }]} />
			</div>
			<List label="Secrets">
				{shown?.map((entry) => {
					const { icon: Sign } = KINDS[entry.kind];
					return (
						<Row
							key={entry.name} lead={<Sign size={16} aria-label={KINDS[entry.kind].one} />} title={entry.label} detail={openOf(entry)} end={entry.used ? `used ${since(entry.used)}` : `saved ${since(entry.changed)}`}
							acts={<>
								<IconButton icon={<Pencil size={16} />} label="Change it" onPress={() => void write(entry)} />
								<IconButton icon={<Trash2 size={16} />} label="Remove it" onPress={() => setOpen({ what: "remove", entry })} />
							</>}
							onPress={() => setOpen({ what: "see", entry })}
						/>
					);
				})}
			</List>
			{list?.length === 0 && <p className="quiet">None yet. The keys of providers and MCP servers come here by themselves.</p>}
			{list && list.length > 0 && shown?.length === 0 && <p className="quiet">{searched.length ? "Nothing found." : "None of this kind yet."}</p>}
			<Log after={[looked, list]} />
			{open?.what === "see" && open.entry && <Seen entry={open.entry} reveal={reveal} onChange={(seen) => open.entry && void write(open.entry, seen)} onClose={close} />}
			{open?.what === "write" && <SecretForm entry={open.entry} kind={kind || undefined} seen={open.seen} onClose={close} />}
			{open?.what === "remove" && open.entry && (
				<Sure title={`Remove “${open.entry.label}”?`} does="Remove" onClose={close} onYes={() => void run(arbor.vault.remove(open.entry?.name ?? ""))}>
					{open.entry.kind === "note" ? "It can't be brought back." : "What uses it will ask for it again. It can't be brought back."}
				</Sure>
			)}
		</Sheet>
	);
}

/** Gives a hidden field's value, which stands in the log then. */
type Reveal = (entry: VaultEntry, field: string) => Promise<string>;

/** One entry with all its fields. What is hidden is dots until it is asked for, and again after a while or when the page is left. */
function Seen({ entry, reveal, onChange, onClose }: { entry: VaultEntry; reveal: Reveal; onChange: (seen: Fields) => void; onClose: () => void }) {
	const [seen, setSeen] = useState<Fields>({});
	const [told, setTold] = useState("");
	useEffect(() => {
		if (!Object.keys(seen).length) return;
		const hide = () => setSeen({});
		const away = () => document.hidden && hide();
		away();
		const timer = setTimeout(hide, SEEN);
		addEventListener("visibilitychange", away);
		return () => (clearTimeout(timer), removeEventListener("visibilitychange", away));
	}, [seen]);
	const show = async (field: string) => {
		if (field in seen) return setSeen(({ [field]: _, ...others }) => others);
		const value = await reveal(entry, field);
		if (value) setSeen((all) => ({ ...all, [field]: value }));
		else setTold("There is nothing in it.");
	};
	const copy = async ({ id, name }: FieldLook) => {
		if (!isHidden(entry.kind, id)) return navigator.clipboard.writeText(entry.open[id]).then(() => setTold(`${name} copied.`));
		const value = seen[id] ?? (await reveal(entry, id));
		setTold(value ? await copySecret({ name: entry.label, value }) : "There is nothing in it.");
	};
	return (
		<Dialog title={entry.label} onClose={onClose} foot={<><Button kind="plain" keys="Esc" onPress={onClose}>Close</Button><Button onPress={() => onChange(seen)}>Change</Button></>}>
			<table className="secret-fields"><tbody>
				{KINDS[entry.kind].fields.filter(({ id }) => isHidden(entry.kind, id) || entry.open[id]).map((field) => {
					const { id, name } = field;
					const hidden = isHidden(entry.kind, id);
					return (
						<tr key={id}>
							<th scope="row">{name}</th>
							<td><code className="mono" dir={id === "text" ? "auto" : "ltr"}>{hidden ? (seen[id] ?? "••••••••") : entry.open[id]}</code></td>
							<td>
								{hidden && <IconButton icon={id in seen ? <EyeOff size={16} /> : <Eye size={16} />} label={`${id in seen ? "Hide" : "Show"}: ${name}`} onPress={() => void run(show(id))} />}
								<IconButton icon={<Copy size={16} />} label={`Copy: ${name}`} onPress={() => void run(copy(field))} />
							</td>
						</tr>
					);
				})}
			</tbody></table>
			{entry.about && <p className="quiet">{entry.about}</p>}
			{entry.ask && <p className="quiet">Arbor asks you before each use. {entry.says}</p>}
			{told && <p className="quiet" role="status">{told}</p>}
		</Dialog>
	);
}

/** What is wrong with what was typed into a field, or nothing. */
const wrongIn = (id: string, value: string): string | undefined =>
	id === "site" && value && !siteOf(value) ? "An address of a site, such as shop.example."
	: id === "number" && value && !/^\d{12,19}$/.test(value.replace(/[\s-]/g, "")) ? "A card's number has 12 to 19 digits."
	: id === "until" && value && !/^(0[1-9]|1[0-2])\/\d\d$/.test(value) ? "The month and the year, such as 08/29." : undefined;
const asKept = (id: string, value: string): string => (id === "site" ? (siteOf(value) ?? value) : id === "number" ? value.replace(/[\s-]/g, "") : id === "text" || id === "password" || id === "value" ? value : value.trim());

/** A new entry of any kind, a key of this name, or another value for one that is there. `seen`: hidden fields that the user has before them already. */
export function SecretForm({ entry, name: known = entry?.name, kind: first = "login", seen = {}, onClose }: { entry?: VaultEntry; name?: string; kind?: SecretKind; seen?: Fields; onClose: () => void }) {
	const [kind, setKind] = useState<SecretKind>(entry?.kind ?? (known ? "key" : first));
	const was: Fields = { ...entry?.open, ...seen };
	const [label, setLabel] = useState(entry?.label ?? "");
	const [name, setName] = useState("");
	const [fields, setFields] = useState<Fields>(was);
	const [tried, setTried] = useState(false);
	const [asks, setAsks] = useState<boolean | null>(entry ? entry.ask : null);
	const form = useId();
	const of = (id: string) => fields[id] ?? "";
	const looks = KINDS[kind].fields;
	/** A card asks unless the user switches that off. Null: it has no such switch. */
	const ask = entry && entry.ask === null || kind === "note" ? null : asks ?? kind === "card";
	/** A hidden field that is left empty stays as it is. */
	const stays = (id: string) => Boolean(entry) && isHidden(kind, id) && !of(id);
	const isWhole = (label.trim() || known) && looks.every(({ id, must }) => !must || of(id).trim() || stays(id));
	const save = () => {
		if (!isWhole) return;
		if (looks.some(({ id }) => wrongIn(id, of(id).trim()))) return setTried(true);
		const typed = Object.fromEntries(looks.map(({ id }) => [id, asKept(id, of(id))]).filter(([id, value]) => (entry ? value !== (was[id] ?? "") && !stays(id) : value)));
		void run((entry ? arbor.vault.change(entry.name, { label: label.trim(), fields: typed, ...(ask !== null && ask !== entry.ask && { ask }) }) : arbor.vault.add({ ...((known ?? name.trim()) && { name: known ?? name.trim() }), label: label.trim(), kind, fields: typed, ...(asks !== null && { ask: asks }) })).then(onClose));
	};
	const called = <div><label htmlFor={`${form}-label`}>{known && !entry ? "What it is for" : "Name"}</label><Field id={`${form}-label`} value={label} onChange={setLabel} onEnter={save} /></div>;
	return (
		<FormDialog
			title={entry ? `Change “${entry.label}”` : known ? `Fill in ${known}` : "New in the vault"} onClose={onClose}
			changed={label !== (entry?.label ?? "") || (asks !== null && asks !== entry?.ask) || name !== "" || looks.some(({ id }) => of(id) !== (was[id] ?? ""))}
			go={<Button kind="go" disabled={!isWhole} onPress={save}>Save</Button>}
		>
			<div className="form">
				{!known && <Segments label="Kind" value={kind} onChange={setKind} options={Object.entries(KINDS).map(([value, { one }]) => ({ value: value as SecretKind, label: one }))} />}
				{(!known || entry) && called}
				{looks.map(({ id, name, hint, mono }) => (
					<div key={id}>
						<label htmlFor={`${form}-${id}`}>{name}</label>
						<Field
							id={`${form}-${id}`} value={of(id)} onChange={(value) => setFields((all) => ({ ...all, [id]: value }))} secret={isHidden(kind, id) && id !== "text"} lines={id === "text" ? 5 : undefined} mono={mono}
							placeholder={entry && isHidden(kind, id) ? "Stays as it is" : hint} wrong={tried ? wrongIn(id, of(id).trim()) : undefined} onEnter={id === "text" ? undefined : save}
						/>
						{id === "site" && siteOf(of(id)) && <p className="quiet">{isSafe(of(id)) ? <>For <span className="mono">{siteOf(of(id))}</span> alone, no other address.</> : "This address isn't safe (http), so Arbor fills nothing in there."}</p>}
					</div>
				))}
				{known && !entry && called}
				{ask !== null && (
					<div>
						<label htmlFor={`${form}-ask`}>Ask me each time</label>
						<Switch id={`${form}-ask`} on={ask} onChange={setAsks} />
						<p className="quiet">Before each use Arbor asks you, in Bypass too. {entry?.says}</p>
					</div>
				)}
				{!known && kind === "key" && (
					<div>
						<label htmlFor={`${form}-name`}>Name for connectors and files</label>
						<Field id={`${form}-name`} value={name} onChange={setName} mono placeholder="mail/password" onEnter={save} />
						<p className="quiet">Left empty, one is made from the name above.</p>
					</div>
				)}
			</div>
		</FormDialog>
	);
}

/** The log's words that need others in a sentence. */
const DID: Record<string, string> = { shown: "looked at", missing: "looked for", allowed: "was allowed", refused: "was refused" };

/** Who had what, the newest first. `after`: what it is read again after, a look at a value and a change of the vault. */
function Log({ after }: { after: unknown[] }) {
	const [log, setLog] = useState<Used>([]);
	const [more, setMore] = useState(true);
	const read = (before: number | null) =>
		arbor.vault.log(before).then((next) => (setLog((all) => (before === null ? next : [...all, ...next])), setMore(next.length > 0)), say);
	useEffect(() => void read(null), after);
	return (
		<section aria-label="Its log">
			<h2>Who used them</h2>
			{log.length === 0 && <p className="quiet">Nobody yet.</p>}
			{log.map(({ at, name, did, who, to, session }, index) => (
				<div className="line-row" key={index}>
					<span><bdi>{who[0]?.toUpperCase()}{who.slice(1)}</bdi> {DID[did] ?? did} <span className="mono">{name}</span>{did === "missing" && ", which isn't there"}{to && <> on <span className="mono">{to.replace(/^https:\/\//, "")}</span></>}{session && <> for <SessionLink id={session} /></>}</span>
					<span className="number end">{ago(at)}</span>
				</div>
			))}
			{more && log.length > 0 && <Button kind="plain" onPress={() => void read(log.at(-1)?.at ?? null)}>Older ones</Button>}
		</section>
	);
}
