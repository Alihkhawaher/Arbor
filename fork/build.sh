#!/usr/bin/env bash
# Builds the fork's .vsix into .tools/: the SDK packages, then the extension (vsce runs the full
# production build: types, lint, webview, bundle). Install it with:
#   code --install-extension .tools/arbor-<version>.vsix
# Run it by the repository's real path, not through a junction or symlink: Vite's webview build fails when it sees
# two spellings of one folder ("fileName ... must be ... neither absolute nor relative").
set -euo pipefail
cd "$(dirname "$0")/.."
source fork/env.sh
# Never build with a telemetry key or collector from this shell: Cline's code puts them in the bundle, and the key's
# address is Cline's.
unset TELEMETRY_SERVICE_API_KEY ERROR_SERVICE_API_KEY ENABLE_ERROR_AUTOCAPTURE CLINE_ENVIRONMENT "${!OTEL_@}"
# Vite and Bun read apps/vscode/.env* by themselves, after the line above.
for file in .env* apps/vscode/.env* apps/vscode/webview-ui/.env*; do
  case "$file" in
    *'*' | *.env.example) ;;
    *) echo "Move $file away first: its values would go into the extension." >&2; exit 1 ;;
  esac
done
bun install
bun run build:sdk
cd apps/vscode
[ -d bin ] || bun run download-ripgrep
version=$(node -p "require('./package.json').version")
# Arbor's own readme for the Details page; the repository's apps/vscode/README.md (empty) comes back after.
trap 'git -C ../.. checkout -- apps/vscode/README.md' EXIT
node ../../fork/vsix-readme.mjs
bun x --package @vscode/vsce vsce package --no-dependencies --allow-package-secrets sendgrid \
	-o "../../.tools/arbor-$version.vsix"
# The build reformats this file (a blank line); keep Cline's, so it never shows as our change.
git -C ../.. checkout -- apps/vscode/proto/cline/ui.proto
