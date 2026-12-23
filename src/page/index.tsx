/** The page, the same in VS Code and in a browser. Whoever loads it calls `show` with the program behind it. */

import type { Program } from "../api";
import { createRoot } from "../view";

export function show(program: Program, into: Element): () => void {
	const root = createRoot(into);
	root.render(<main className="arbor">Arbor</main>);
	void program;
	return () => root.unmount();
}
