/** Whose subscription a provider uses: who is signed in, and the question which account it is to be, with the sign-in for another one. */

import type { KnownProvider, Provider, SignIn } from "../../api";
import { Button, Link } from "../parts/button";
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

/**
 * `onChoose`: with `provider` as it was saved with a new sign-in, or without for the account of this computer. Closed before that, the sign-in is
 * cancelled; where the page itself is gone, as VS Code does with a hidden one, it goes on.
 */
export function WhichAccount({ known, provider, onChoose, onCancel }: { known: KnownProvider; provider: Provider; onChoose: (saved?: Provider) => void; onCancel?: () => void }) {
	const begun = useRef<Promise<SignIn> | null>(null);
	const gone = useRef(false);
	const [at, setAt] = useState<Partial<SignIn> | null>(null);
	const [problem, setProblem] = useState("");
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
		setAt({}), setProblem("");
		const own = (begun.current = arbor.accounts.start(provider));
		try {
			const started = await own;
			if (begun.current !== own) return;
			setAt(started);
			if (started.page) void run(arbor.shell.openLink(started.page));
			const saved = await arbor.accounts.done(started.account);
			if (begun.current !== own) return;
			begun.current = null; // It is the provider's now.
			onChoose(saved);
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
			{at.page && <p><Link onPress={() => void run(arbor.shell.openLink(at.page!))}>The browser didn't open?</Link></p>}
			<div className="buttons"><Button kind="plain" onPress={() => (end(), setAt(null))}>Cancel</Button></div>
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
