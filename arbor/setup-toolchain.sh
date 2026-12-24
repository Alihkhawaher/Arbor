#!/usr/bin/env bash
# Puts what Arbor is built and tested with into .tools/, apart from what the computer has: Bun, Node and gitleaks, for Windows
# (Git Bash), Linux and macOS. Each file is checked against its maker's list of sums. What is there already stays; to renew a
# tool, delete its folder. Then: source arbor/env.sh
set -euo pipefail
BUN=1.4.2 NODE=24.24.0 GITLEAKS=8.30.1
cd "$(dirname "$0")/.."
git config core.hooksPath .husky

case "$(uname -s)" in
	Linux) system=linux ;;
	Darwin) system=darwin ;;
	MINGW* | MSYS*) system=windows ;;
	*) echo "Arbor is not built on $(uname -s)." >&2; exit 1 ;;
esac
case "$(uname -m)" in
	x86_64) chip=x64 ;;
	arm64 | aarch64) chip=arm64 ;;
	*) echo "Arbor is not built on $(uname -m)." >&2; exit 1 ;;
esac
packed=tar.gz
[ $system = windows ] && packed=zip

# get <folder in .tools> <address of the files> <file> <list of sums>
get() {
	[ -d ".tools/$1" ] && return
	local new=".tools/new-$1"
	rm -rf "$new" && mkdir -p "$new/in"
	echo "Getting $3"
	curl -fsSL -o "$new/$3" "$2/$3"
	curl -fsSL "$2/$4" | tr -d '\r' | grep "[ *]$3\$" >"$new/sum" || { echo "$4 doesn't name $3." >&2; exit 1; }
	(cd "$new" && if command -v sha256sum >/dev/null; then sha256sum -c sum; else shasum -a 256 -c sum; fi)
	case "$3" in
		*.zip) unzip -q "$new/$3" -d "$new/in" ;;
		*) tar -xzf "$new/$3" -C "$new/in" ;;
	esac
	# Bun and Node come in a folder that is named after the version or the system.
	local inside=("$new/in"/*)
	if [ ${#inside[@]} = 1 ] && [ -d "${inside[0]}" ]; then mv "${inside[0]}" ".tools/$1"; else mv "$new/in" ".tools/$1"; fi
	rm -rf "$new"
}

get bun "https://github.com/oven-sh/bun/releases/download/bun-v$BUN" "bun-$system-${chip/arm64/aarch64}.zip" SHASUMS256.txt
get node "https://nodejs.org/dist/v$NODE" "node-v$NODE-${system/windows/win}-$chip.$packed" SHASUMS256.txt
get gitleaks "https://github.com/gitleaks/gitleaks/releases/download/v$GITLEAKS" "gitleaks_${GITLEAKS}_${system}_$chip.$packed" "gitleaks_${GITLEAKS}_checksums.txt"

source arbor/env.sh
echo "Bun $(bun --version), Node $(node --version), gitleaks $(gitleaks version)"
