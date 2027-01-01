/** The model servers: which are set up, and the form for one. Its fields come from the table of known providers. */

import type { KnownProvider, Provider } from "../../api";
import { Plus, RefreshCw } from "../../view/icons";
import { formOf, useKept } from "../kept";
import { askModels, LOADS, loadModels, nameFor, titlesOf, useOffered } from "../models";
import { Button, IconButton, Link } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field } from "../parts/field";
import { Mark } from "../parts/mark";
import { List, Row } from "../parts/row";
import { FormDialog, Sure } from "../parts/sheet";
import { arbor, run, useAsked } from "../program";
import { many } from "../say";
import { type Child, useEffect, useId, useRef, useState } from "../view";
import { Account, WhichAccount, Whose } from "./account";

/** The fields of one provider, filled in, tried and saved. `first`: there was none before. `onSaved`: it has models, too. `onChanged`: something is typed that isn't saved, or no more. */
export function ProviderForm(p: { known: KnownProvider[]; provider?: Provider; begin?: string; first?: boolean; onSaved: () => void; onChanged?: (changed: boolean) => void }) {
	const [typed] = useState(() => formOf<{ id: string; name: string | null; values: Record<string, string> }>(`provider ${p.provider?.id ?? ""}`));
	const [id, setId] = useState(p.provider?.known ?? typed?.id ?? p.begin ?? p.known[0]?.id ?? "");
	const known = p.known.find((each) => each.id === id);
	const offered = useOffered();
	const nameAt = (at: Provider["values"], own = "") => nameFor(known?.name ?? "", at, (offered ?? []).map(({ provider }) => provider).filter((each) => each.id !== own));
	// Null: nobody typed one, so it goes with the address.
	const [begins] = useState(() => (p.provider && p.provider.name !== nameAt(p.provider.values, p.provider.id) ? p.provider.name : null));
	const [name, setName] = useState<string | null>(typed ? typed.name : begins);
	const [values, setValues] = useState<Record<string, string>>(typed?.values ?? {});
	const [saved, setSaved] = useState(p.provider);
	const isOpen = (key: string) => known?.fields.some((field) => field.key === key && !field.secret);
	useKept(`provider ${saved?.id ?? ""}`, { id, name, values: Object.fromEntries(Object.entries(values).filter(([key]) => isOpen(key))) });
	const now = JSON.stringify([name, values]);
	const [last, setLast] = useState(JSON.stringify([begins, {}]));
	useEffect(() => p.onChanged?.(now !== last), [now === last]);
	const [state, setState] = useState<{ busy: boolean; problem: string }>({ busy: false, problem: "" });
	const loads = offered?.some((each) => each.loads && (p.first || each.provider.id === saved?.id)) ?? false;
	// What is wrong with it already, before anything is tried here.
	const problem = state.problem || (!state.busy && offered?.find((each) => each.provider.id === saved?.id)?.problem);
	const own = useId();
	const gone = useRef(false);
	useEffect(() => () => void (gone.current = true), []);
	// The way with a subscription instead of a key, or back to the key when it is that one.
	const [plan, byKey] = [p.known.find((each) => each.id === known?.plan), p.known.find((each) => each.plan === id)];
	const other = p.provider ? undefined : (plan ?? byKey);
	const [which, setWhich] = useState(false); // It asks which account of a subscription it is to be.
	if (!known) return null;
	const turn = (next: string) => {
		// One press has made it, and it didn't answer: who takes another way doesn't keep it.
		if (byKey && saved) void run(arbor.backend.removeProvider(saved.id));
		setWhich(next === plan?.id), setId(next), setSaved(undefined), setState({ busy: false, problem: "" });
	};
	const kept = (key: string) => saved?.secrets.includes(key) ?? false;
	const valueOf = ({ key, default: usual }: KnownProvider["fields"][number]) => values[key] ?? saved?.values[key] ?? usual;
	const proposed = nameAt(Object.fromEntries(known.fields.filter(({ secret }) => !secret).map((field) => [field.key, valueOf(field).trim()])), saved?.id);
	const lacks = known.fields.find((field) => field.required && !valueOf(field).trim() && !(field.secret && kept(field.key)));
	const plain = known.fields.filter(({ secret }) => !secret).map((field) => [field.key, valueOf(field).trim()]);
	const given: Provider = { id: saved?.id ?? "", name: name?.trim() || proposed, known: known.id, values: Object.fromEntries(plain), secrets: saved?.secrets ?? [] };
	/** `done`: the program has saved it already. */
	const save = async ({ account }: Pick<Provider, "account"> = saved ?? {}, done?: Provider) => {
		setState({ busy: true, problem: "" });
		try {
			const secrets = known.fields.filter(({ key, secret }) => secret && values[key] !== undefined).map(({ key }) => [key, values[key].trim()]);
			const provider = done ?? await arbor.backend.saveProvider({ ...given, account }, Object.fromEntries(secrets));
			// It is kept, also when it doesn't answer: the next try changes this one.
			setSaved(provider);
			setLast(now);
			const models = await askModels(provider.id, true);
			setState({ busy: false, problem: models.length ? "" : "It answers, but has no models." });
			if (models.length && !gone.current) p.onSaved();
		} catch (error) {
			setState({ busy: false, problem: error instanceof Error ? error.message : String(error) });
		}
	};
	return (
		<form className="form" onSubmit={(event) => (event.preventDefault(), lacks || which || (byKey && !p.provider && !saved?.account ? setWhich(true) : void save()))}>
			{!p.provider && p.known.length > 1 && (
				<Choice
					label="Provider" value={byKey?.id ?? id} disabled={state.busy} onChange={(next) => (turn(next), setValues({}))}
					options={p.known.filter((each) => !p.known.some((one) => one.plan === each.id)).map((each) => ({ value: each.id, label: each.name, detail: each.about, group: each.local ? "On your own computers" : "On the net" }))}
				/>
			)}
			{other && <div><Button disabled={state.busy} onPress={() => turn(other.id)}>{plan ? `Use your ${plan.name.split(",")[0]} subscription` : "Use a key instead"}</Button>{plan && <Whose key={plan.id} id={plan.id} about={plan.about} />}</div>}
			{which && <WhichAccount known={known} provider={given} onChoose={(done) => (setWhich(false), void save({}, done))} onCancel={p.provider && (() => setWhich(false))} />}
			{p.provider && byKey && !which && <div><p><Account of={p.provider} words="Signed in as " /></p><Button disabled={state.busy} onPress={() => setWhich(true)}>Use another account</Button></div>}
			{other && plan && <p>Or use a key:</p>}
			{!which && known.fields.map((field) => (
				<div key={`${id} ${field.key}`}>
					<label htmlFor={`${own}-${field.key}`}>{field.label}</label>
					{field.choices.length ? (
						<Choice id={`${own}-${field.key}`} label={field.label} value={valueOf(field)} onChange={(value) => setValues({ ...values, [field.key]: value })} options={field.choices.map((value) => ({ value, label: value }))} />
					) : (
						<Field
							id={`${own}-${field.key}`} value={field.secret ? (values[field.key] ?? "") : valueOf(field)} secret={field.secret} mono={field.key === "url"}
							placeholder={field.secret && kept(field.key) ? "In the vault. Type a new one to change it" : field.required ? undefined : "Not needed"}
							onChange={(value) => setValues({ ...values, [field.key]: value })}
						/>
					)}
					{field.help && <p className="quiet">{field.help}</p>}
					{field.key === "key" && known.keyPage && <p><Link onPress={() => void run(arbor.shell.openLink(known.keyPage))}>Get a key</Link></p>}
				</div>
			))}
			{!which && (p.provider || name !== null || proposed !== known.name) && <div><label htmlFor={`${own}-name`}>Name</label><Field id={`${own}-name`} value={name ?? proposed} onChange={setName} placeholder={proposed} /></div>}
			{!which && problem && <p className="field-wrong" role="alert">{problem}</p>}
			{loads && <p className="with-mark" role="status"><Mark state="working" />{LOADS}. {p.first ? "It goes on by itself." : "You can close this: it goes on by itself."}</p>}
			{!which && <div className="buttons">
				<Button kind="go" submit disabled={state.busy || Boolean(lacks)}>{state.busy ? (loads ? "Waits for the model" : "Asks the server") : state.problem ? "Try again" : p.first ? "Connect" : "Save"}</Button>
			</div>}
		</form>
	);
}

/** The form in a window of its own. `provider`: null for a new one. */
export function ProviderDialog(p: { provider: Provider | null; title: string; end?: Child; onClose: () => void }) {
	const [known] = useAsked(() => arbor.backend.knownProviders(true));
	const [changed, setChanged] = useState(false);
	return known && (
		<FormDialog title={p.title} onClose={p.onClose} changed={changed} out="Close" end={p.end}>
			<ProviderForm known={known} provider={p.provider ?? undefined} onSaved={p.onClose} onChanged={setChanged} />
		</FormDialog>
	);
}

/** The part of the settings with all of them. */
export function Providers() {
	const [known] = useAsked(() => arbor.backend.knownProviders());
	const offered = useOffered();
	const [open, setOpen] = useState<Provider | "new" | null>(null);
	const [removing, setRemoving] = useState<Provider | null>(null);
	const close = () => setOpen(null);
	const titles = titlesOf((offered ?? []).map(({ provider }) => provider));
	const titleOf = ({ id, name }: Provider) => titles.get(id) ?? name;
	return (
		<section aria-label="Providers">
			<div className="title-line">
				<h2>Providers</h2>
				<IconButton icon={<RefreshCw size={16} />} label="Ask all for their models again" onPress={() => void loadModels(true)} />
				<Button icon={<Plus size={16} />} onPress={() => setOpen("new")}>Add one</Button>
			</div>
			<List label="Providers">
				{offered?.map(({ provider, models, problem, loads }) => {
					const about = provider.values.url || known?.find(({ id, name }) => id === provider.known && name !== provider.name)?.name;
					// While a form is open the list asks nobody, and after it anew: the user may have taken another account.
					const isPlan = !open && known?.some(({ plan }) => plan === provider.known);
					return <Row
						key={provider.id} title={titleOf(provider)} lead={<Mark state={problem ? "failed" : loads ? "working" : "done"} />} onPress={() => setOpen(provider)}
						detail={problem || (loads && LOADS) || (isPlan ? <Account of={provider} about={about} /> : about)} end={problem || loads ? undefined : many(models.length, "model")}
					/>;
				})}
			</List>
			{offered?.length === 0 && <p className="quiet">None yet: add the server your models run on.</p>}
			{open && (
				<ProviderDialog
					provider={open === "new" ? null : open} title={open === "new" ? "Add a provider" : titleOf(open)} onClose={close}
					end={open !== "new" && <Button kind="risky" onPress={() => (setRemoving(open), close())}>Remove</Button>}
				/>
			)}
			{removing && (
				<Sure title={`Remove “${titleOf(removing)}”?`} does="Remove" onClose={() => setRemoving(null)} onYes={() => void run(arbor.backend.removeProvider(removing.id))}>
					{removing.account ? "Arbor signs out of its account, and that sign-in goes. The one of this computer stays." : "Its key goes from the vault."} Sessions that use it ask for another model.
				</Sure>
			)}
		</section>
	);
}
