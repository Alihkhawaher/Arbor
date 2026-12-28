/** How to set Arbor up and get the most out of it. It comes with the package: it can be read before there is a model. */

import { Sheet } from "../parts/sheet";
import { arbor, useAsked } from "../program";
import { Text } from "../text/text";

export function GuideScreen() {
	const [guide = ""] = useAsked(() => arbor.shell.guide());
	const [, title, text] = /^# (.+)\n([^]*)$/.exec(guide) ?? [, "The guide", guide];
	return <Sheet title={title!}><Text text={text!} /></Sheet>;
}
