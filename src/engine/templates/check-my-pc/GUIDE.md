# Check my PC: the guide

`look.ps1` prints a line for each thing: `ok`, `LOOK` (worth a look, not always a fault) or `info`, a code, what it is, and what was found. Judge it as somebody who knows PCs: 13 programs that start with Windows are no fault on a fast PC, and the user may want things the way they are. Say what a change brings, honestly. If nothing needs fixing, say that and stop.

## Rules

- **Nothing is changed before the user has said yes to it**, by its code. Then one change at a time, each as its own command.
- **Never:** turn off or weaken a protection (Defender, firewall, updates, BitLocker, User Account Control), delete or move the user's files, uninstall a program, end a program or service you weren't told to, "clean" the registry, install drivers or tools from anywhere but Windows, winget or the maker's own site, or restart the PC. For these, say what you would do, and the user does it.
- **An administrator is needed** where the table says so. Windows then shows its own question, which only the user can answer; say so before you run the command. If they say no there, go on with the next one.
- Commands below work in Git Bash and in PowerShell as they stand. `explorer.exe` opens the page and still ends with code 1: that is no fault. `winget` accepts the licence of what it installs: name it with the question.
- A new program or variable reaches only programs started afterwards. Say at the end what to start again.
- What `look.ps1` found is about this PC. Outside this session send it nowhere, and put it into no web search; search only for a general question, such as a fault's code.

## Speed

| Code | When it is worth something | What to do | Undo |
|---|---|---|---|
| S1, S4 | the processor is busy while nobody works | name the program and what it is for; the user decides | |
| S2, S3 | less than 15 % of the memory is free | name what holds it; browsers and apps that needn't be open; more memory if it is always so | |
| S5, S6 | Windows waits for a restart, or ran for weeks and is slow | the user restarts, after saving their work | |
| S7 | a power saver plan on a PC with a mains plug | `powercfg -setactive 381b4222-f694-41f0-9685-ff5bb260df2e` (balanced) | the same with the plan it had: `powercfg -getactivescheme` before |
| S8 | programs in it that aren't needed at each start | say which are needed (protection, sound, drivers, sync, what the user works with) and which likely not; then open the page where the user turns them off: `explorer.exe ms-settings:startupapps` | the same page |
| S9 | Program Compatibility Assistant holds hundreds of MB | it notes every program started by an app that stays open, and can grow for weeks. Administrator: `powershell -NoProfile -Command 'Start-Process sc.exe -Verb RunAs -Wait -ArgumentList config,PcaSvc,start=,disabled'`, off after the next restart. Only its pop-ups on old programs are lost | the same with `demand` |

## Drives

| Code | When it is worth something | What to do | Undo |
|---|---|---|---|
| D1 | little room on a drive, above all on Windows' own | show what takes the room, only looking and one folder at a time: the user's own first (Downloads, AppData), never a scan of the whole drive in one go. Windows' own clean-up: `explorer.exe ms-settings:storagesense`. The user deletes | |
| D2 | anything but Healthy | **say it first and plainly: copy what matters to another drive now**, then replace the drive. No repair tools before the copy | |
| D3 | many GB of temporary files | the same clean-up page; never by a command of yours | |

## Windows

| Code | When it is worth something | What to do | Undo |
|---|---|---|---|
| W1 | Windows 10, or a version whose support has ended | Windows 10 gets no more safety updates unless the PC is enrolled for extended ones. For another version look up the end of its support on learn.microsoft.com/lifecycle. The user updates: `explorer.exe ms-settings:windowsupdate` | |
| W2 | the last update is older than two months | the same page | |
| W3 | no protection is on, or its list is old | say it plainly. Another program may protect the PC, or the user may have turned it off on purpose: ask. They turn it on in `explorer.exe windowsdefender:` | |
| W4 | a device with a fault | name it and what its code means. Often a driver from the PC's or part's maker; the user installs it | |
| W5 | blue screens, hardware errors, a drive asked again, ends without a shutdown | the most important line after D2 and W3. `powershell -NoProfile -ExecutionPolicy Bypass -File look.ps1 -Faults` shows when and what. Look for a pattern (one stop code, the same hour, after a new driver) and say what you know and what you guess. An end without a shutdown can be a power cut or the button | |
| W6 | a graphics driver of more than a year, or a screen running below what it can | the driver from the maker's own site; the screen in `explorer.exe ms-settings:display-advanced`. An old driver that works is no fault | |

## Coding

Only what the user needs: ask what they work with before you offer Python, Node.js or GitHub's program.

Where it says `INSTALL` below, write out `winget install --exact --source winget --silent --accept-package-agreements --accept-source-agreements --id`

| Code | What it is for | What to do | Administrator | Undo |
|---|---|---|---|---|
| C1, C2 | versions of files, checkpoints in Arbor, and Git Bash for commands | `INSTALL Git.Git` | Windows asks | `winget uninstall --id Git.Git` |
| C3 | files deeper than 260 characters | `git config --global core.longpaths true` | no | `git config --global --unset core.longpaths` |
| C4 | commits need a name and an email | ask for both; `git config --global user.name "..."`, `git config --global user.email "..."` | no | the same with `--unset` |
| C5 | the same as C3 for every program | `powershell -NoProfile -Command 'Start-Process reg.exe -Verb RunAs -Wait -ArgumentList add,HKLM\SYSTEM\CurrentControlSet\Control\FileSystem,/v,LongPathsEnabled,/t,REG_DWORD,/d,1,/f'` | yes | the same with `/d,0` |
| C6 | Python; the Store's placeholder only opens the Store | `INSTALL Python.Python.3.14` | no | `winget uninstall --id Python.Python.3.14` |
| C7 | Python prints every language, Arabic too | `setx PYTHONUTF8 1`; an old script that reads a file in Windows' own encoding may need a change | no | `reg delete 'HKCU\Environment' -v PYTHONUTF8 -f` |
| C11 | models and scripts from Linux say `python3`, and get the Store's placeholder instead of the Python that is there | `python -c "import shutil, sys; p = sys._base_executable; shutil.copy2(p, p.replace('python.exe', 'python3.exe'))"` lays a copy of `python.exe` beside it under that name | when Python lies in Program Files: then the user runs it in a terminal they started as administrator | delete that `python3.exe` |
| C8 | JavaScript | `INSTALL OpenJS.NodeJS.LTS` | Windows asks | `winget uninstall --id OpenJS.NodeJS.LTS` |
| C9 | GitHub from the command line; the user signs in with `gh auth login` in their own terminal | `INSTALL GitHub.cli` | Windows asks | `winget uninstall --id GitHub.cli` |
| C10 | everything above is installed with it | "App Installer" in the Microsoft Store | no | |
