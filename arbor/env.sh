# source arbor/env.sh: the repo's own Bun and Node first on PATH (see setup-toolchain.sh)
_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$_root/.tools/node:$_root/.tools/bun-windows-x64:$_root/.tools/gitleaks:$PATH"
unset _root
