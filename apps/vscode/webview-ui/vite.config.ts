/// <reference types="vitest/config" />

import { writeFileSync } from "node:fs"
import tailwindcss from "@tailwindcss/vite"
import { resolve } from "path"
import { defineConfig, loadEnv, type Plugin, ViteDevServer } from "vite"
import { recordBundleInputs } from "../../../scripts/third-party-notices/vite"

// Custom plugin to write the server port to a file
const writePortToFile = (): Plugin => {
	return {
		name: "write-port-to-file",
		configureServer(server: ViteDevServer) {
			server.httpServer?.once("listening", () => {
				const address = server.httpServer?.address()
				const port = typeof address === "object" && address ? address.port : null

				if (port) {
					const portFilePath = resolve(__dirname, ".vite-port")
					writeFileSync(portFilePath, port.toString())
				} else {
					console.warn("[writePortToFile] Could not determine server port")
				}
			})
		},
	}
}

// Arbor: our own runtime under React's names. ARBOR_VIEW=react runs the page, or its tests, on React to compare.
const view = resolve(__dirname, "../../../sdk/packages/view/src").replaceAll("\\", "/")
const runtime =
	process.env.ARBOR_VIEW === "react"
		? [
				{ find: /^react(?=\/|$)/, replacement: resolve(__dirname, "node_modules/react") },
				{ find: /^react-dom(?=\/|$)/, replacement: resolve(__dirname, "node_modules/react-dom") },
			]
		: [
				{ find: /^react\/jsx-(dev-)?runtime$/, replacement: `${view}/jsx-runtime.ts` },
				{ find: /^react-dom\/client$/, replacement: `${view}/client.ts` },
				{ find: /^react-dom(\/test-utils)?$/, replacement: `${view}/dom.ts` },
				{ find: /^react$/, replacement: `${view}/index.ts` },
			]

const isDevBuild = process.argv.includes("--dev-build")

// VS Code launch configurations load apps/vscode/.env for the extension host,
// but pre-launch webview tasks run as separate processes. Load the parent .env
// here so F5 builds get the same build-time constants in the webview bundle.
const parentEnv = loadEnv(process.env.NODE_ENV || "development", resolve(__dirname, ".."), "")
for (const [key, value] of Object.entries(parentEnv)) {
	process.env[key] ??= value
}

export default defineConfig({
	esbuild: { jsx: "automatic" },
	base: "./",
	plugins: [
		tailwindcss(),
		writePortToFile(),
		// The extension build lists the webview's third-party code in its notices from this file.
		recordBundleInputs(resolve(__dirname, "../dist/.third-party/webview-inputs.json")),
	],
	test: {
		environment: "jsdom",
		// Packages that ask for React get the same runtime as the page.
		server: {
			deps: {
				inline: [
					/react/,
					/radix/,
					/styled-components/,
					/use-(callback-ref|sidecar|composed-ref|latest|isomorphic)/,
					/testing-library/,
				],
			},
		},
		globals: true,
		setupFiles: ["./src/setupTests.ts"],
		coverage: {
			provider: "v8",
			reportOnFailure: true,
			reporter: ["html", "lcov", "text"],
			reportsDirectory: "./coverage",
			exclude: [
				"**/*.{spec,test}.{js,jsx,ts,tsx,mjs,cjs}",

				"**/*.d.ts",
				"**/vite-env.d.ts",
				"**/*.{config,setup}.{js,ts,mjs,cjs}",

				"**/*.{css,scss,sass,less,styl}",
				"**/*.{svg,png,jpg,jpeg,gif,ico}",

				"**/*.{json,yaml,yml}",

				"**/__mocks__/**",
				"node_modules/**",
				"build/**",
				"coverage/**",
				"dist/**",
				"public/**",

				"src/services/grpc-client.ts",
			],
		},
	},
	build: {
		outDir: "build",
		// The oldest VS Code we support, 1.101, embeds Chromium 134 (Electron 35.5.1).
		target: "chrome122",
		reportCompressedSize: false,
		// Only minify in production build
		minify: !isDevBuild,
		// Enable inline source maps for dev build
		sourcemap: isDevBuild ? "inline" : false,
		rollupOptions: {
			output: {
				inlineDynamicImports: true,
				entryFileNames: `assets/[name].js`,
				chunkFileNames: `assets/[name].js`,
				assetFileNames: `assets/[name].[ext]`,
				// Disable compact output for dev build
				compact: !isDevBuild,
				// Add generous formatting for dev build
				...(isDevBuild && {
					generatedCode: {
						constBindings: false,
						objectShorthand: false,
						arrowFunctions: false,
					},
				}),
			},
		},
		chunkSizeWarningLimit: 100000,
	},
	server: {
		host: "127.0.0.1",
		port: 25463,
		fs: {
			allow: [resolve(__dirname), view, resolve(__dirname, "../src/shared")],
		},
		hmr: {
			host: "127.0.0.1",
			protocol: "ws",
		},
		cors: {
			origin: "*",
			methods: "*",
			allowedHeaders: "*",
		},
	},
	define: {
		__NODE_PLATFORM__: JSON.stringify(process.platform),
		"process.env.CLINE_ENVIRONMENT": JSON.stringify(process.env.CLINE_ENVIRONMENT ?? "production"),
		"process.env.IS_DEV": JSON.stringify(process.env.IS_DEV),
		"process.env.IS_TEST": JSON.stringify(process.env.IS_TEST),
		"process.env.CI": JSON.stringify(process.env.CI),
	},
	resolve: {
		// In tests too a package's modules are taken, not its require() form, so that the names above hold in it.
		mainFields: ["browser", "module", "jsnext:main", "jsnext"],
		alias: [
			...runtime,
			{ find: /^@(?=\/)/, replacement: resolve(__dirname, "./src") },
			{ find: "@components", replacement: resolve(__dirname, "./src/components") },
			{ find: "@context", replacement: resolve(__dirname, "./src/context") },
			{ find: "@shared", replacement: resolve(__dirname, "../src/shared") },
			{ find: "@utils", replacement: resolve(__dirname, "./src/utils") },
		],
	},
})
