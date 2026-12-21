#!/usr/bin/env bash
# Builds the fork's .vsix into .tools/: the SDK packages, then the extension (vsce runs the full
# production build: types, lint, webview, bundle). Install it with:
#   code --install-extension .tools/arbor-<version>.vsix
# Run it by its real path, C:\Developments\cline-fork: on ALI-PC D:\Developments is a junction to C:\developments, and
# Vite's webview build fails on the two spellings ("fileName ... must be ... neither absolute nor relative").
set -euo pipefail
cd "$(dirname "$0")/.."
source fork/env.sh
bun install
bun run build:sdk
cd apps/vscode
[ -d bin ] || bun run download-ripgrep
version=$(node -p "require('./package.json').version")
bun x --package @vscode/vsce vsce package --no-dependencies --allow-package-secrets sendgrid \
	-o "../../.tools/arbor-$version.vsix"
# The build reformats this file (a blank line); keep Cline's, so it never shows as our change.
git -C ../.. checkout -- apps/vscode/proto/cline/ui.proto
