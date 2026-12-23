import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { recordBundleInputs } from "../../../../scripts/third-party-notices/vite";

const mermaidChunkGroups = [
	{
		name: "mermaid-parser",
		maxSize: 450_000,
		test: /node_modules[\\/](?:\.bun[\\/])?@mermaid-js[+]parser/,
	},
	{
		name: "mermaid-langium",
		test: /node_modules[\\/](?:\.bun[\\/])?langium/,
	},
	{
		name: "mermaid-layout",
		maxSize: 450_000,
		test: /node_modules[\\/](?:\.bun[\\/])?(?:cytoscape|cytoscape-cose-bilkent|dagre|elkjs)/,
	},
	{
		name: "mermaid-markup",
		test: /node_modules[\\/](?:\.bun[\\/])?(?:katex|dompurify)/,
	},
];

export default defineConfig({
	plugins: [
		tailwindcss(),
		// The CLI embeds dist/webview verbatim, so the list goes beside it, not in it.
		recordBundleInputs(
			path.resolve(__dirname, "../../dist/webview-inputs.json"),
		),
	],
	oxc: { jsx: { runtime: "automatic" } },
	resolve: {
		alias: {
			"@": path.resolve(__dirname, "./src"),
		},
		dedupe: ["react", "react-dom"],
	},
	base: "./",
	server: {
		cors: true,
		headers: {
			"Access-Control-Allow-Origin": "*",
		},
		hmr: {
			host: "localhost",
		},
	},
	build: {
		outDir: "../../dist/webview",
		emptyOutDir: true,
		cssMinify: "esbuild",
		chunkSizeWarningLimit: 600,
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: mermaidChunkGroups,
				},
			},
		},
	},
});
