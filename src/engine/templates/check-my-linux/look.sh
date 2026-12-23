#!/bin/sh
# Looks at this Linux and prints a table. Changes nothing, sends nothing, needs no root. Plain sh, for any distribution.
user_locale=${LC_ALL:-${LC_CTYPE:-${LANG:-}}}
LC_ALL=C; export LC_ALL
began=$(date +%s)
# Where the programs of the administrator are, which other users often don't have in their path.
PATH=$PATH:/usr/local/sbin:/usr/sbin:/sbin

row() { printf '%-4s %-4s %-28s %s\n' "$1" "$2" "$3" "$4"; }
part() { printf '\n== %s\n' "$1"; }
have() { command -v "$1" >/dev/null 2>&1; }
# Mark a row: "ok" when the test that follows holds, else "LOOK".
judge() { if [ "$@" ] 2>/dev/null; then echo ok; else echo LOOK; fi; }
# Ends what takes too long, where that is possible.
brief() { if have timeout; then timeout 8 "$@"; else "$@"; fi 2>/dev/null; }
first() { "$@" 2>/dev/null | head -n 1; }
conf() { cat "$1" 2>/dev/null; }

# All of it is read before any of it runs, and nothing it starts can eat the rest: it often comes through standard input.
look() {
[ -r /etc/os-release ] && . /etc/os-release
wsl=
grep -qi microsoft /proc/version 2>/dev/null && wsl=yes
# In a container the kernel and the clock are another machine's.
own=yes
[ -n "$wsl" ] || [ -e /.dockerenv ] || [ -e /run/.containerenv ] || [ -e /run/systemd/container ] && own=

part System
row info L1 'Linux' "${PRETTY_NAME:-$(uname -s)}, kernel $(uname -r), $(uname -m)${wsl:+, in WSL}"
if [ -n "${SUPPORT_END:-}" ]; then
    row "$(judge "$(date +%Y%m%d)" -lt "$(echo "$SUPPORT_END" | tr -d -)")" L2 'Supported until' "$SUPPORT_END"
fi
up=$(cut -d. -f1 /proc/uptime 2>/dev/null)
row info L3 'Since the last start' "$((${up:-0} / 86400)) days"
again=
[ -e /var/run/reboot-required ] && again='yes, for an update'
newest=$(ls -1t /lib/modules 2>/dev/null | head -n 1)
[ -z "$again" ] && [ -n "$own" ] && [ -n "$newest" ] && [ ! -d "/lib/modules/$(uname -r)" ] && again="yes, its kernel was replaced by $newest"
row "$(judge -z "$again")" L4 'Waits for a restart' "${again:-no}"
if have systemctl && [ -d /run/systemd/system ]; then
    failed=$(brief systemctl --failed --no-legend --plain | awk '{print $1}' | tr '\n' ' ')
    row "$(judge -z "$failed")" L5 'Services that failed' "${failed:-none}"
fi
if [ -n "$own" ] && have timedatectl; then
    clock=$(brief timedatectl show -p NTPSynchronized --value)
    [ -n "$clock" ] && row "$(judge "$clock" = yes)" L6 'Clock set by the network' "$clock"
fi

part Speed
cores=$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1)
load=$(cut -d' ' -f2 /proc/loadavg)
row "$(judge "$(echo "$load" | cut -d. -f1)" -le "$cores")" S1 'Load of 5 minutes' "$load on $cores processors"
awk -v room="$cores" '
    /^MemTotal/ {all=$2} /^MemAvailable/ {free=$2} /^SwapTotal/ {swap=$2} /^SwapFree/ {left=$2}
    END {
        printf "%-4s %-4s %-28s %.1f GB free of %.1f GB\n", (free > all * 0.15 ? "ok" : "LOOK"), "S2", "Memory", free/1048576, all/1048576
        if (!swap) mark = (all < 8388608 ? "LOOK" : "info"); else mark = (swap - left < swap * 0.5 ? "ok" : "LOOK")
        printf "%-4s %-4s %-28s %s\n", mark, "S3", "Swap", (swap ? sprintf("%.1f of %.1f GB in use", (swap-left)/1048576, swap/1048576) : "none")
    }' /proc/meminfo
# From /proc, as not every Linux has ps, and busybox' has no such options.
top_five() { cat /proc/[0-9]*/"$1" 2>/dev/null | awk "$2" | sort -rn | head -n 5 | awk "$3"; }
row info S4 'Most memory' "$(top_five status '/^Name/ {name=$2} /^VmRSS/ {print $2, name}' '{printf "%s %.1f GB, ", $2, $1/1048576}')"
row info S5 'Most processor time' "$(top_five stat '{name=$0; sub(/^[0-9]+ \(/, "", name); sub(/\).*/, "", name); gsub(/ /, "_", name); sub(/.*\) /, ""); print $12+$13, name}' '{printf "%s %.1f min, ", $2, $1/6000}')"
if [ -r /proc/pressure/io ]; then
    waits=$(sed -n 's/^some.*avg300=\([0-9]*\).*/\1/p' /proc/pressure/io)
    row "$(judge "${waits:-0}" -lt 10)" S6 'Waits for its drives' "${waits:-0} % of the last 5 minutes"
fi
governor=$(conf /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor)
[ -n "$governor" ] && row "$(judge "$governor" != powersave -o -d /sys/devices/system/cpu/intel_pstate -o -d /sys/devices/system/cpu/amd_pstate)" S7 'Processor speed' "$governor"
killed=$(brief journalctl -k --since '-30 days' --no-pager -q | grep -c 'Out of memory')
[ "${killed:-0}" -gt 0 ] && row LOOK S8 'Ended for lack of memory' "$killed programs in 30 days"

part Drives
brief df -P | awk 'NR > 1 && ($6 == "/" || $1 ~ /^\/dev\// && $1 !~ /loop/ || $1 ~ /:|\/.*\//) && $6 !~ /^\/(snap|mnt\/[a-z]$|usr\/lib\/|run|init|etc\/)/ {
    used = $5 + 0; printf "%-4s %-4s %-28s %.1f GB free of %.1f GB\n", (used < 85 || $4 > 20971520 ? "ok" : "LOOK"), "D1", "Room on " $6, $4/1048576, $2/1048576 }'
brief df -Pi | awk 'NR > 1 && $1 !~ /loop/ && $5 + 0 > 85 { printf "%-4s %-4s %-28s %s of its files used\n", "LOOK", "D2", "Files on " $6, $5 }'
if [ -d /var/log/journal ]; then
    row info D3 'System log' "$(brief journalctl --disk-usage | grep -o '[0-9.]*[KMG]' | head -n 1)"
fi
if have docker; then
    held=$(brief docker system df --format '{{.Type}} {{.Size}}, {{.Reclaimable}} unused' | tr '\n' ';')
    row info D4 'Docker holds' "${held:-not to be asked by this user}"
fi

part 'Updates and safety'
if have apt-get; then
    list=$(brief apt-get -s -o Debug::NoLocking=true upgrade | grep '^Inst')
    count=$(printf '%s' "$list" | grep -c '^Inst')
    safety=$(printf '%s' "$list" | grep -ci 'security')
    row "$(judge "$safety" -eq 0 -a "$count" -lt 50)" U1 'Updates that wait' "$count, $safety of them for safety"
    row "$(judge -e /etc/apt/apt.conf.d/20auto-upgrades)" U2 'Updates by itself' "$([ -e /etc/apt/apt.conf.d/20auto-upgrades ] && echo 'set up' || echo 'not set up')"
elif have dnf; then
    count=$(brief dnf -q -C check-update | grep -c '^[A-Za-z0-9]')
    row "$(judge "$count" -lt 50)" U1 'Updates that wait' "$count, by its last look"
elif have apk; then
    count=$(brief apk version -l '<' | grep -c '<')
    row "$(judge "$count" -lt 20)" U1 'Updates that wait' "$count, by its last look"
elif have pacman; then
    count=$(brief pacman -Qu | wc -l)
    row "$(judge "$count" -lt 50)" U1 'Updates that wait' "$count, by its last look"
fi
if [ -z "$wsl" ]; then
    wall=
    grep -q '^ENABLED=yes' /etc/ufw/ufw.conf 2>/dev/null && wall=ufw
    [ -z "$wall" ] && have firewall-cmd && [ "$(brief firewall-cmd --state)" = running ] && wall=firewalld
    [ -z "$wall" ] && have systemctl && [ "$(brief systemctl is-active nftables)" = active ] && wall=nftables
    row "$(judge -n "$wall")" U3 'Firewall' "${wall:-none seen; the provider may have its own}"
fi
if have ss; then
    open=$(ss -Htln 2>/dev/null | awk '{print $4}' | grep -v -e '^127\.' -e '^\[::1\]' -e '%lo:' | sed 's/.*://' | sort -nu | tr '\n' ' ')
    row info U4 'Ports open to others' "${open:-none}"
fi
if [ -r /etc/ssh/sshd_config ]; then
    # The first word on a thing counts, and the folder's come first where the file names the folder.
    more=; shut=
    grep -qi '^[[:space:]]*include' /etc/ssh/sshd_config && more=/etc/ssh/sshd_config.d
    for file in ${more:+"$more"/*.conf}; do [ -e "$file" ] && [ ! -r "$file" ] && shut=yes; done
    said=$(cat ${more:+"$more"/*.conf} /etc/ssh/sshd_config 2>/dev/null)
    key() { printf '%s\n' "$said" | awk -v name="$1" 'tolower($1) == name { print tolower($2); exit }'; }
    words=$(key passwordauthentication); root=$(key permitrootlogin)
    if [ -n "$shut" ]; then
        row info U5 'ssh with a password' 'only root may read it: sshd -T says it'
        row info U6 'ssh as root' 'only root may read it: sshd -T says it'
    else
        row "$(judge "$words" = no)" U5 'ssh with a password' "${words:-not set, so yes}"
        row "$(judge "$root" != yes)" U6 'ssh as root' "${root:-not set, so only with a key}"
    fi
fi

part Coding
tool() { # code, what it is, program, how it says its version
    if have "$3"; then row ok "$1" "$2" "$(first "$3" "$4")"; else row LOOK "$1" "$2" missing; fi
}
tool C1 Git git --version
if have git; then
    who='not set'
    [ -n "$(git config --global user.name)" ] && [ -n "$(git config --global user.email)" ] && who=set
    row "$(judge "$who" = set)" C2 'Git: name and email' "$who"
fi
tool C3 curl curl --version
tool C4 'C compiler' cc --version
tool C5 make make --version
tool C6 Python python3 --version
if have python3; then
    lacks=
    python3 -c 'import ensurepip, venv' 2>/dev/null || lacks='venv '
    python3 -m pip --version >/dev/null 2>&1 || lacks="${lacks}pip"
    row "$(judge -z "$lacks")" C7 'Python: venv and pip' "${lacks:+missing: }${lacks:-there}"
fi
tool C8 Node.js node --version
tool C9 'GitHub command line' gh --version
tool C10 'ripgrep, fast search' rg --version
tool C11 'jq, reads JSON' jq --version
tool C12 'tmux, work goes on' tmux -V
if have docker; then
    if brief docker info >/dev/null; then row ok C13 Docker "$(first docker --version)"; else row LOOK C13 Docker 'there, but not to be used by this user, or not running'; fi
fi
utf=no
case "$user_locale" in *[Uu][Tt][Ff]*8*) utf=yes ;; esac
row "$(judge "$utf" = yes)" C14 'Text in UTF-8' "${user_locale:-not set}"
watches=$(conf /proc/sys/fs/inotify/max_user_watches)
[ -n "$watches" ] && row "$(judge "$watches" -ge 200000)" C15 'Files that can be watched' "$watches"
files=$(ulimit -n)
[ "$files" = unlimited ] || row "$(judge "$files" -ge 1024)" C16 'Files open at once' "$files"

if [ -n "$wsl" ]; then
    part WSL
    row "$(judge -d /run/systemd/system)" X1 'systemd runs' "$([ -d /run/systemd/system ] && echo yes || echo no)"
    row info X2 'Where your files are' "$HOME is fast; Windows' drives under /mnt are many times slower for projects"
fi

printf '\nLooked for %s seconds. LOOK is worth a look, not always a fault: GUIDE.md says what each means.\n' "$(($(date +%s) - began))"
}
look </dev/null
