#!/usr/bin/env bash
# Puts the toolchain this repo needs into .tools/ (ignored by git), without touching the PC's own Node or Bun:
# Bun 1.4.2 (package.json pins it), Node 24 LTS (better-sqlite3 has no prebuilt binary for Node 23) and gitleaks
# (Cline's pre-commit hook scans for secrets with it).
# Then:  source fork/env.sh
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .tools
exclude=$(git rev-parse --git-path info/exclude) # in a worktree, .git is a file
grep -qx ".tools/" "$exclude" 2>/dev/null || echo ".tools/" >> "$exclude"
if [ ! -x .tools/bun-windows-x64/bun.exe ]; then
	curl -sSL -o .tools/bun.zip https://github.com/oven-sh/bun/releases/download/bun-v1.4.2/bun-windows-x64.zip
	(cd .tools && unzip -q -o bun.zip && rm bun.zip)
fi
if [ ! -x .tools/node/node.exe ]; then
	v=$(curl -s https://nodejs.org/dist/index.json | python -c "import json,sys; print(next(r['version'] for r in json.load(sys.stdin) if r['version'].startswith('v24.')))")
	curl -sSL -o .tools/node.zip "https://nodejs.org/dist/$v/node-$v-win-x64.zip"
	(cd .tools && unzip -q -o node.zip && rm node.zip && mv "node-$v-win-x64" node)
fi
if [ ! -x .tools/gitleaks/gitleaks.exe ]; then
	v=$(curl -s https://api.github.com/repos/gitleaks/gitleaks/releases/latest | python -c "import json,sys; print(json.load(sys.stdin)['tag_name'])")
	curl -sSL -o .tools/gl.zip "https://github.com/gitleaks/gitleaks/releases/download/$v/gitleaks_${v#v}_windows_x64.zip"
	(cd .tools && mkdir -p gitleaks && unzip -q -o gl.zip -d gitleaks && rm gl.zip)
fi
.tools/bun-windows-x64/bun.exe --version
.tools/node/node.exe --version
