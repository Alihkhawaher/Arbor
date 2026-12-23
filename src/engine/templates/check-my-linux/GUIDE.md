# Check my Linux: the guide

`look.sh` prints a line for each thing: `ok`, `LOOK` (worth a look, not always a fault) or `info`, a code, what it is, and what was found. Judge it as somebody who runs servers: a small server with one job needs no compiler and no Node.js, and a machine behind a firewall of its provider needs none of its own. Ask what it is for, if that isn't clear. If nothing needs fixing, say that and stop.

## Reaching it

- **Over ssh**, from Git Bash: `ssh -o BatchMode=yes USER@HOST sh -s < look.sh`. From PowerShell: `Get-Content -Raw look.sh | ssh -o BatchMode=yes USER@HOST "tail -n +2 | tr -d '\r' | sh -s"`.
- **WSL**, from Git Bash: `wsl.exe -d NAME -- sh -s < look.sh`. From PowerShell: `Get-Content -Raw look.sh | wsl.exe -d NAME -- sh -c "tail -n +2 | tr -d '\r' | sh -s"`.
- **Every later command** goes as one text in quotes, so that Windows changes nothing in it: `ssh -o BatchMode=yes USER@HOST 'COMMAND'`; for WSL from Git Bash `MSYS_NO_PATHCONV=1 wsl.exe -d NAME -- sh -c 'COMMAND'`, from PowerShell the same without the first word.
- You can't type a password or answer a program's question, and you never ask the user for a password. If ssh wants one, or asks about a new host, the user runs `ssh USER@HOST` once in their own terminal. For a sign-in with a key they run `ssh-keygen -t ed25519` there, then `ssh-copy-id USER@HOST` in Git Bash.
- **Root:** try `sudo -n true`. If it wants a password, give the user the command to run in their own terminal, and look at the result afterwards.

## Rules

- **Nothing is changed before the user has said yes to it**, by its code. Then one change at a time, each as its own command.
- **Never:** delete or move files, databases, containers, images or volumes, restart the machine or a service that others use, format or repartition, open a port, turn off or weaken a protection, change users or passwords, upgrade to a new release of the distribution, or run a script straight from the web (`curl ... | sh`). For these, say what you would do, and the user does it.
- **Never lock the user out.** Before anything on ssh or the firewall: a second session stays open, ssh's own port is allowed first, `sshd -t` finds no fault, and a new sign-in is tried before the old session is closed. If a sign-in with a key hasn't been seen to work, leave the password on.
- Before you change a file under `/etc`, copy it to `/root/arbor-backup/` with the date in its name, and say so. Never beside itself: many folders there are read whole. Put settings into a file of their own (`/etc/sysctl.d/`, `/etc/ssh/sshd_config.d/`) where there is a folder for it: undoing is then taking that file away.
- Install with the distribution's own program only: `apt-get install -y`, `dnf install -y`, `pacman -S --noconfirm --needed`, `apk add`. Below, `INSTALL` stands for the right one; write it out. On Debian and Ubuntu `apt-get update` comes before the first. Keep the list of what was NEW: undoing removes only those (`apt-get remove`, `dnf remove`, `pacman -R`, `apk del`), first with `-s` or without `-y` to see what goes along. If it names anything else, stop: Python, for one, holds up half of Ubuntu.
- What was found is about this machine. Outside this session send it nowhere, and put no name, address or port of it into a web search.

## System

| Code | When it is worth something | What to do |
|---|---|---|
| L2 | the support has ended or ends soon | no more safety updates: plan a new release with the user. Where the row is missing, look up the version's end on the distribution's own site |
| L3, L4 | an update waits for a restart | the user restarts, at a time that suits who uses it |
| L5 | a service failed | `systemctl status NAME` and `journalctl -u NAME -n 50 --no-pager`, say why; a repair is a change of its own |
| L6 | the clock isn't set by the network | signs in and certificates fail with a wrong clock. Root: `timedatectl set-ntp true`; undo with `false` |

## Speed

| Code | When it is worth something | What to do |
|---|---|---|
| S1, S5 | more load than processors for long | name what makes it; the user decides |
| S2, S4, S8 | little memory is free, or programs were ended for lack of it | name what holds it; a limit for that service, or more memory. After S8 look at S3 |
| S3 | no swap with less than 8 GB of memory, or more than half in use | root, on ext4 or xfs with room, and only when `swapon --show` is empty and there is no `/swapfile`: a file of 2 to 4 GB with `fallocate -l 2G /swapfile`, `chmod 600 /swapfile`, `mkswap /swapfile`, `swapon /swapfile`, and the line `/swapfile none swap sw 0 0` in `/etc/fstab`. Undo: `swapoff /swapfile`, that line, that file. Not in WSL, a container, or on btrfs or zfs |
| S6 | it waits for its drives | `iostat -x 1 3` or `pidstat -d 1 3` (package sysstat) shows who writes |
| S7 | `powersave` on a server that is meant to be fast | root: `cpupower frequency-set -g schedutil`; it lasts until the next start. Not where a laptop runs on its battery |

## Drives

| Code | When it is worth something | What to do |
|---|---|---|
| D1, D2 | little room, or too many small files | the command below the table shows where; the user deletes |
| D3 | the system log holds many GB | root: `/etc/systemd/journald.conf.d/size.conf` with two lines, `[Journal]` and `SystemMaxUse=500M`, then `systemctl restart systemd-journald`. Old entries go for good: say so. Undo: the file |
| D4 | Docker holds much that nobody uses | say what `docker system df -v` shows. `docker system prune` deletes stopped containers and unused images for good: the user runs it |

```sh
du -x -h -d 2 / 2>/dev/null | sort -h | tail -n 20
```

On a machine of its own, not a rented one, ask for the drives' health as well: root, `smartctl -H /dev/sda` (package smartmontools). Anything but PASSED: **a copy of what matters comes first.**

## Updates and safety

| Code | When it is worth something | What to do |
|---|---|---|
| U1 | updates wait, those for safety first | root: `apt-get update`, then `DEBIAN_FRONTEND=noninteractive apt-get -y -o Dpkg::Options::=--force-confold upgrade` (it keeps the settings files as they are; without this it stops half-way at a question); `dnf upgrade -y`, `apk upgrade`; on Arch `pacman -Syu` with its news read before. Services may restart: say so. No undo in one step |
| U2 | safety updates don't come by themselves | Debian, Ubuntu, root: `INSTALL unattended-upgrades`, `/etc/apt/apt.conf.d/20auto-upgrades` with both lines on `"1"`. Undo: both on `"0"` |
| U3 | no firewall on a machine the internet reaches | first U4, and the ports the user needs. Ubuntu, root: `ufw allow PORT/tcp` with ssh's own port, which `echo ${SSH_CONNECTION##* }` says in the very session you use, then the others, then `ufw --force enable` (without `--force` it asks). Undo: `ufw disable`. Docker's open ports pass by ufw |
| U4 | a database, a panel or a test server is open to others | name each port and its program (`sudo ss -tlnp`); better listening on 127.0.0.1 only. A change of that service: ask |
| U5, U6 | ssh with a password, or as root, from the internet | only when a sign-in with a key has been seen to work, and only the line of the code the user said yes to: U5 `PasswordAuthentication no`; U6 `PermitRootLogin prohibit-password`, and that only where `sshd -T` says `permitrootlogin yes`, as it would loosen a `no`. Into `/etc/ssh/sshd_config.d/00-arbor.conf`, if `/etc/ssh/sshd_config` has an `Include` line for that folder; else change the line in that file itself. `sshd -t`, `systemctl reload ssh` (or `sshd`), and then `sshd -T` has to show the new value. Undo: the file or line, and a reload. The rules above on locking out |

## Coding

Only on a machine where somebody writes code, and only what they work with.

| Code | What it is for | What to do |
|---|---|---|
| C1, C2 | Git, and a name and email for commits | `INSTALL git`; ask for both; `git config --global user.name "..."`, `user.email "..."` |
| C3, C10, C11, C12 | what nearly every script and coding agent uses | `INSTALL curl ripgrep jq tmux`; on Rocky and Alma ripgrep comes from EPEL |
| C4, C5 | building programs, and many packages of Python and Node.js | Debian, Ubuntu: `INSTALL build-essential pkg-config`; Fedora: `INSTALL gcc make pkgconf-pkg-config`; Alpine: `INSTALL build-base`; Arch: `INSTALL base-devel` |
| C6, C7 | Python with rooms of their own for projects | Debian, Ubuntu: `INSTALL python3 python3-venv python3-pip`. Packages go into a project's `.venv`, never into the system's Python (no `--break-system-packages`) |
| C8 | JavaScript | the distribution's `nodejs` and `npm`; where that is too old, the way nodejs.org names, with the user |
| C9 | GitHub from the command line | `INSTALL gh` (`github-cli` on Arch and Alpine) where the distribution has it, else as cli.github.com says; the user signs in themselves |
| C13 | Docker without root | the user has to be in the group `docker`, and that is as good as root: say so and let them decide |
| C14 | every language in file names and output, Arabic too | Debian, Ubuntu, root: `INSTALL locales`, then `update-locale LANG=C.UTF-8`. Undo: `update-locale` with what it was. New sign-ins only |
| C15 | editors and dev servers see changes in large projects | root: `fs.inotify.max_user_watches=524288` in `/etc/sysctl.d/60-watches.conf`, then `sysctl -p /etc/sysctl.d/60-watches.conf`. Undo: the file; the old number is back after a restart |
| C16 | builds and servers that open many files | a limit for that service or user, not for all |

## WSL

| Code | When it is worth something | What to do |
|---|---|---|
| X1 | services such as Docker need systemd | root: `systemd=true` under `[boot]` in `/etc/wsl.conf`. The user then runs `wsl --shutdown`, which ends every WSL. Undo: the line |
| X2 | projects lie under `/mnt/c` | many times slower there. Offer to clone them into the Linux home; the old folder stays |

WSL takes up to half of the PC's memory; `memory=8GB` under `[wsl2]` in `.wslconfig` in the Windows user's folder limits it.
