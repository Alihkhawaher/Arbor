/** Themes to try the page on: Arbor's own two, and the colours VS Code gives in some of its. */

interface Theme {
	/** The class VS Code puts on the body; none in a browser. */
	kind?: string;
	colors?: [ground: string, text: string, border?: string, focus?: string];
	/** The ground of its side bar, where that is another. */
	side?: string;
}
export const THEMES: Record<string, Theme> = {
	light: {},
	dark: {},
	"code-light": { kind: "vscode-light", colors: ["#ffffff", "#3b3b3b", , "#005fb8"], side: "#f8f8f8" },
	"code-dark": { kind: "vscode-dark", colors: ["#1f1f1f", "#cccccc", , "#0078d4"], side: "#181818" },
	contrast: { kind: "vscode-high-contrast", colors: ["#000000", "#ffffff", "#6fc3df", "#f38518"] },
	"contrast-light": { kind: "vscode-high-contrast vscode-high-contrast-light", colors: ["#ffffff", "#292929", "#0f4a85", "#006bbd"] },
	// Hard ones: little contrast of their own, and a ground with a colour.
	solarized: { kind: "vscode-light", colors: ["#fdf6e3", "#657b83"] },
	purple: { kind: "vscode-dark", colors: ["#2d2b55", "#ffffff"] },
};

/** How a page begins in this theme. */
export function begins(theme: string, css: string): string {
	const { kind, colors: [ground, text, border, focus] = [], side } = THEMES[theme] ?? {};
	const colors = {
		"--vscode-editor-background": ground, "--vscode-editor-foreground": text, "--vscode-foreground": text, "--vscode-contrastBorder": border,
		"--vscode-sideBar-background": side, "--vscode-focusBorder": focus,
	};
	const style = Object.entries(colors).filter(([, color]) => color).map(([name, color]) => `${name}: ${color}`).join("; ");
	return `<!doctype html><html lang="en" style="${style}"><meta charset="utf-8"><title>Arbor</title><style>${css}</style><body class="${kind ?? ""}" ${kind ? "" : `data-look="${theme}"`}>`;
}
