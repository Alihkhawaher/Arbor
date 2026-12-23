# source arbor/env.sh: Arbor's own Bun, Node and gitleaks first (setup-toolchain.sh gets them). Not to be run by itself.
_arbor="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.tools"
[ -d "$_arbor" ] || echo "Arbor's tools are not there yet: bash arbor/setup-toolchain.sh" >&2
# Node's programs are in its folder on Windows, in bin elsewhere. The second Bun is where it was put before.
PATH="$_arbor/node/bin:$_arbor/node:$_arbor/bun:$_arbor/bun-windows-x64:$_arbor/gitleaks:$PATH"
export PATH
unset _arbor
