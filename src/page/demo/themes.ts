/** Themes to try the look on: Arbor's own two, and the colours VS Code gives in some of its. */

export interface Theme {
	/** The class VS Code puts on the body; none in a browser. */
	kind?: string;
	look?: "light" | "dark";
	editor?: [ground: string, text: string];
	side?: [ground: string, text: string];
	border?: string;
}
export const THEMES: Record<string, Theme> = {
	light: { look: "light" },
	dark: { look: "dark" },
	"code-light": { kind: "vscode-light", editor: ["#ffffff", "#3b3b3b"], side: ["#f8f8f8", "#3b3b3b"] },
	"code-dark": { kind: "vscode-dark", editor: ["#1f1f1f", "#cccccc"], side: ["#181818", "#cccccc"] },
	contrast: { kind: "vscode-high-contrast", editor: ["#000000", "#ffffff"], side: ["#000000", "#ffffff"], border: "#6fc3df" },
	"contrast-light": {
		kind: "vscode-high-contrast vscode-high-contrast-light",
		editor: ["#ffffff", "#292929"],
		side: ["#ffffff", "#292929"],
		border: "#0f4a85",
	},
	// Hard ones: little contrast of their own, and a ground with a colour.
	solarized: { kind: "vscode-light", editor: ["#fdf6e3", "#657b83"], side: ["#eee8d5", "#586e75"] },
	purple: { kind: "vscode-dark", editor: ["#2d2b55", "#ffffff"], side: ["#222244", "#a599e9"] },
};

export function putOn(name: string, place: string): void {
	const { kind, look, editor, side, border } = THEMES[name] ?? THEMES.dark;
	const { body, documentElement: root } = document;
	body.className = kind ?? "";
	body.dataset.place = place;
	if (look) {
		body.dataset.look = look;
	}
	const colors = {
		"--vscode-editor-background": editor?.[0],
		"--vscode-editor-foreground": editor?.[1],
		"--vscode-foreground": editor?.[1],
		"--vscode-sideBar-background": side?.[0],
		"--vscode-sideBar-foreground": side?.[1],
		"--vscode-contrastBorder": border,
	};
	for (const [key, value] of Object.entries(colors)) {
		value && root.style.setProperty(key, value);
	}
}
