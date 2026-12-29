/** What each version of Arbor brought, the newest first. */

import { MAIL, type News } from "../../api";
import { Sheet } from "../parts/sheet";
import { Button, Link } from "../parts/button";
import { arbor, begun, go, run, useAsked } from "../program";
import { Text } from "../text/text";
import { useEffect } from "../view";

const PARTS: [keyof News & ("fresh" | "better" | "fixed"), string][] = [["fresh", "New"], ["better", "Better"], ["fixed", "Fixed"]];

export function NewsScreen() {
	const [all] = useAsked(() => arbor.shell.news());
	// Who reads it needs no row at the bell about it any more.
	useEffect(() => void arbor.notices.settle("news").catch(() => {}), []);
	return (
		<Sheet title="What's new" about={`This is Arbor ${begun.version}.`} end={<Button onPress={() => go({ page: "guide" })}>Read the guide</Button>}>
			{all?.map((one) => (
				<section key={one.version} className="version" aria-label={`Arbor ${one.version}`}>
					<h2>{one.version} <span className="quiet">{new Date(`${one.day}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}</span></h2>
					{PARTS.map(([part, name]) => one[part].length > 0 && <section key={part} aria-label={name}><h3>{name}</h3><Text text={one[part].map((line) => `- ${line}`).join("\n")} /></section>)}
				</section>
			))}
			{all?.length === 0 && <p className="quiet">Nothing is written about the versions here.</p>}
			<section className="maker quiet" aria-label="Technlov"><span>Technlov</span><span>IT for offices and companies</span>
				{["https://technlov.com", MAIL].map((to) => <Link key={to} to={to} tip="" onPress={(event) => (event.preventDefault(), void run(arbor.shell.openLink(to)))}>{to.replace(/^\w+:(\/\/)?/, "")}</Link>)}</section>
		</Sheet>
	);
}
