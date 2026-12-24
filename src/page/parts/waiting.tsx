/** What didn't come from Arbor's own hand, whole, before anything of it begins: the user allows it or takes it away. */

import { seen } from "../say";
import type { Child } from "../view";
import { Button } from "./button";

/** `text`: all that it would do or say. `children`: what else counts. The buttons stand below, so that one passes by all of it. */
export function Waiting(p: { why: string; careful: string; text: string; onAllow: () => void; onRemove: () => void; children?: Child }) {
	return (
		<div className="strange">
			<p>{p.why} Nothing of it begins before your yes. {p.careful}</p>
			<pre className="output" dir="auto">{seen(p.text)}</pre>
			{p.children}
			<div className="buttons">
				<Button kind="go" onPress={p.onAllow}>Allow</Button>
				<Button kind="risky" onPress={p.onRemove}>Remove</Button>
			</div>
		</div>
	);
}
