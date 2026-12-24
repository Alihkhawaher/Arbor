# source arbor/env.sh, in bash or zsh: Arbor's own Bun, Node and gitleaks first (setup-toolchain.sh gets them). Not to be run by itself.
# zsh knows no BASH_SOURCE; there the file that is read is $0. CDPATH would lead `cd` elsewhere.
_arbor="$(CDPATH= cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)/.tools"
if [ ! -d "$_arbor/node" ]; then
	echo "Arbor's tools are not in $_arbor. From Arbor's folder: bash arbor/setup-toolchain.sh" >&2
	unset _arbor
	return 1
fi
# Node's programs are in its folder on Windows, in bin elsewhere. The second Bun is where it was put before.
PATH="$_arbor/node/bin:$_arbor/node:$_arbor/bun:$_arbor/bun-windows-x64:$_arbor/gitleaks:$PATH"
export PATH
unset _arbor
