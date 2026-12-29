/** The sync with the Windows app, on the vault's page: the number to compare, the way out, and what came of it. The Windows app asks. */

import type { VaultSync } from "../../api";
import { ChevronRight } from "../../view/icons";
import { Button } from "../parts/button";
import { Mark } from "../parts/mark";
import { arbor, run } from "../program";
import { names, useEffect, useRef, useState } from "../view";

export type SyncState = Awaited<ReturnType<VaultSync["state"]>>;

/** What it says is read out as it changes, each once: so its place is there before there is something to say. */
export function Sync({ can, why, now, last }: SyncState) {
	const [open, setOpen] = useState(false);
	const box = useRef<HTMLDivElement | null>(null);
	const runs = Boolean(now);
	const ran = useRef(runs);
	useEffect(() => {
		if (ran.current === runs) return;
		ran.current = runs;
		setOpen(false);
		// The button that was pressed is gone or off: the keyboard goes on at the one that is there now. Never out of another window.
		if (document.hasFocus() && document.activeElement?.matches("body, :disabled")) (runs ? box.current : box.current?.parentElement)?.querySelector<HTMLElement>(".button")?.focus({ preventScroll: true });
	}, [runs]);
	const told = useRef(false);
	told.current = !now && Boolean(last);
	useEffect(() => {
		// What came of it goes with the page. One that runs goes on.
		const leave = () => void (told.current && arbor.vaultSync.cancel().catch(() => {}));
		addEventListener("pagehide", leave);
		return () => (removeEventListener("pagehide", leave), leave());
	}, []);
	return (
		<>
			{!can && !now && why && <p className="quiet">{why}</p>}
			<div className={names("sync", now && "runs", now?.step === "asks" && "asks")} ref={box}>
				<div role="status">
					{now?.step === "starts" && <p className="with-mark"><Mark state="working" /><span>The Windows app is being started. That can take some seconds.</span></p>}
					{now?.step === "asks" && <>
						<p>Look at the Windows app:</p>
						<b dir="ltr"><span aria-hidden="true">{now.number}</span><span className="unseen">{[...now.number].join(" ")}</span></b>
						<p className="quiet">Nothing goes over until you say yes there, to the same number.</p>
					</>}
					{now?.step === "works" && <p className="with-mark"><Mark state="working" /><span>Doing what you said yes to.</span></p>}
					{!now && last && <p className="with-mark"><Mark state={last.bad ? "failed" : "done"} /><span>{last.says}</span></p>}
				</div>
				{now && <Button onPress={() => void run(arbor.vaultSync.cancel())}>Cancel</Button>}
				{!now && last && last.failed.length > 0 && (
					<div className="done">
						<button type="button" className="line-row" aria-expanded={open} onClick={() => setOpen(!open)}><span className="bad">{last.failed.length === 1 ? "One" : last.failed.length.toLocaleString("en")} failed</span><ChevronRight size={14} className="fold" /></button>
						{open && <div className="opened-row"><dl>{last.failed.map(({ label, why }, at) => [<dt key={at} dir="auto">{label}</dt>, <dd key={`${at} why`}>{why}</dd>])}</dl></div>}
					</div>
				)}
			</div>
		</>
	);
}
