# Source this before running tests: `source arbor/env.sh && source arbor/test-home.sh`.
# Some tests write to the user's own folders (~/.arbor, ~/.cline). They get a made-up home in .tools/, never the real
# one: what a test leaves in ~/.arbor also keeps Arbor's first start from copying the user's data there.
home="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.tools/made-up-home"
# Chrome on Windows refuses to be controlled when its user has no AppData folder.
rm -rf "$home" && mkdir -p "$home/AppData/Local" "$home/AppData/Roaming"
export BUN_INSTALL_CACHE_DIR="${BUN_INSTALL_CACHE_DIR:-$HOME/.bun/install/cache}"
if command -v cygpath >/dev/null; then
	home="$(cygpath -m "$home")"
	BUN_INSTALL_CACHE_DIR="$(cygpath -m "$BUN_INSTALL_CACHE_DIR")"
fi
export HOME="$home" USERPROFILE="$home"
unset home
