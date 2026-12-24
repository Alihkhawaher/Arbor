# source arbor/test-home.sh: a made-up home folder in .tools/ for this shell, empty each time, so that a try-out of Arbor never
# touches the real ~/.arbor. The tests in src have one of their own and don't need it.
_cache="${BUN_INSTALL_CACHE_DIR:-$HOME/.bun/install/cache}"
_home="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.tools/made-up-home"
# Without these two folders Chrome and Edge refuse to be driven on Windows.
rm -rf "$_home" && mkdir -p "$_home/AppData/Local" "$_home/AppData/Roaming"
if command -v cygpath >/dev/null; then
	_home="$(cygpath -m "$_home")"
	_cache="$(cygpath -m "$_cache")"
fi
export HOME="$_home" USERPROFILE="$_home" BUN_INSTALL_CACHE_DIR="$_cache"
unset _home _cache
