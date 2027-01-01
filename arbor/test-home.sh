# source arbor/test-home.sh, in bash or zsh: a made-up home folder in .tools/ for this shell, empty each time, so that a try-out of
# Arbor never touches the real ~/.arbor, and never finds the Windows app that is installed, or the programs of the Claude app and the Codex app. The tests in src have one of their own and don't need it.
_cache="${BUN_INSTALL_CACHE_DIR:-$HOME/.bun/install/cache}"
# zsh knows no BASH_SOURCE; there the file that is read is $0. CDPATH would lead `cd` elsewhere.
_home="$(CDPATH= cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
# What follows empties a folder: only ever in the repository of this file.
if [ -z "$_home" ] || [ ! -f "$_home/arbor/test-home.sh" ] || [ ! -f "$_home/src/check.ts" ]; then
	echo "This is not Arbor's folder: '$_home'. There is no made-up home, and HOME is still yours. Do: source arbor/test-home.sh" >&2
	unset _home _cache
	return 1 || exit 1
fi
_home="$_home/.tools/made-up-home"
# Without these two folders Chrome and Edge refuse to be driven on Windows.
rm -rf "$_home" && mkdir -p "$_home/AppData/Local" "$_home/AppData/Roaming"
if command -v cygpath >/dev/null; then
	_home="$(cygpath -m "$_home")"
	_cache="$(cygpath -m "$_cache")"
fi
export HOME="$_home" USERPROFILE="$_home" LOCALAPPDATA="$_home/AppData/Local" APPDATA="$_home/AppData/Roaming" BUN_INSTALL_CACHE_DIR="$_cache"
unset _home _cache
