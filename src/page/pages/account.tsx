/** Whose subscription a provider uses: who is signed in, and the question which account it is to be, with the sign-in for another one. */

import type { KnownProvider, Provider, SignIn } from "../../api";
import { Button, Link } from "../parts/button";
import { Field } from "../parts/field";
import { Mark } from "../parts/mark";
import { arbor, run, useAsked } from "../program";
import { useEffect, useRef, useState } from "../view";

/** Who is signed in comes a moment later; until then, and when nobody is or it can't be said, `about`. */
export function useAccount(known: string, account?: string) {
	const [at] = useAsked(() => arbor.accounts.of(known, account).catch(() => null), [known, account]);
	return at?.name ? at : null;
}
export const Whose = ({ id, about }: { id: string; about: string }) => <p className="quiet">{useAccount(id)?.about ?? about}</p>;
/** The account alone, for the list; `words` before it. */
export const Account = ({ of: { known, account }, words = "", about }: { of: Provider; words?: string; about?: string }) => {
	const at = useAccount(known, account);
	return <>{at ? words + at.name : about}</>;
};

/** `onChoose`: with the name of a new sign-in, or without one for the account of this computer. Gone before that, nothing is left of a sign-in. */
export function WhichAccount({ known, onChoose, onCancel }: { known: KnownProvider; onChoose: (account?: string) => void; onCancel?: () => void }) {
	const begun = useRef<Promise<SignIn> | null>(null);
	const gone = useRef(false);
	const [at, setAt] = useState<Partial<SignIn> | null>(null);
	const [problem, setProblem] = useState("");
	const [code, setCode] = useState<string | null>(null); // Null: the browser did open.
	const failed = (error: unknown) => setProblem(error instanceof Error ? error.message : String(error));
	const [here] = useAsked(() => arbor.accounts.of(known.id).catch((error) => {
		// Without the program there is nothing to choose: for a new provider trying it says what to do, and one that is there keeps what it has.
		if (!gone.current) onCancel ? failed(error) : onChoose();
		return null;
	}));
	const end = () => {
		begun.current?.then(({ account }) => arbor.accounts.cancel(account)).catch(() => {});
		begun.current = null;
	};
	useEffect(() => () => ((gone.current = true), end()), []);
	const signIn = async () => {
		setAt({}), setProblem(""), setCode(null);
		const own = (begun.current = arbor.accounts.start(known.id));
		try {
			const started = await own;
			if (begun.current !== own) return;
			setAt(started);
			if (!started.code) void run(arbor.shell.openLink(started.page));
			await arbor.accounts.done(started.account);
			if (begun.current !== own) return;
			begun.current = null; // It is the provider's now.
			onChoose(started.account);
		} catch (error) {
			if (begun.current !== own) return;
			end(), setAt(null), failed(error);
		}
	};
	if (here === undefined) return <p className="with-mark" role="status"><Mark state="working" />Looks who is signed in</p>;
	if (at) return (
		<div>
			<p className="with-mark" role="status"><Mark state="working" />Waits for your sign-in</p>
			<p>Sign in in your browser. The page takes the account your browser is signed in to; switch there for another one.</p>
			{at.page && code === null && <p><Link onPress={() => setCode("")}>The browser didn't open?</Link></p>}
			{at.page && code !== null && <p><Link onPress={() => void run(arbor.shell.openLink(at.page!))}>Open the page</Link>{at.code && ", sign in there, and paste here the code that it gives:"}</p>}
			{at.code && code !== null && <Field label="Code" mono value={code} onChange={setCode} onEnter={() => void run(arbor.accounts.code(at.account!, code))} />}
			<div className="buttons">
				{at.code && code !== null && <Button disabled={!code.trim()} onPress={() => void run(arbor.accounts.code(at.account!, code))}>Use the code</Button>}
				<Button kind="plain" onPress={() => (end(), setAt(null))}>Cancel</Button>
			</div>
		</div>
	);
	return (
		<div className="form" role="group" aria-label="Which account?">
			<b>Which account?</b>
			{here && <div><Button onPress={() => onChoose()}>{here.name || "The one of this computer"}</Button><p className="quiet">The one {here.program} uses on this computer</p></div>}
			<div><Button onPress={() => void signIn()}>{here ? "Another account" : "Sign in"}</Button><p className="quiet">You sign in in your browser, for Arbor alone</p></div>
			{problem && <p className="field-wrong" role="alert">{problem}</p>}
			{onCancel && <div className="buttons"><Button kind="plain" onPress={onCancel}>Keep it as it is</Button></div>}
		</div>
	);
}
