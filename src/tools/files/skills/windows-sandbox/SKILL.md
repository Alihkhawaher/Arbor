---
name: windows-sandbox
platform: win32
description: Run or test something in Windows Sandbox, a throwaway Windows desktop that forgets everything when it closes (an installer, a script, a program you don't trust, a clean-machine test). How to check it is there, start it with only the folders it needs, run commands, get the results back and close it.
---

# Windows Sandbox

Windows Sandbox is a clean Windows desktop in a light virtual machine. It starts in seconds, runs as the
administrator account `WDAGUtilityAccount`, and everything in it is thrown away when it closes, except what was
written to a writable shared folder. Use it to try an installer or a program on a clean machine, to run something
you don't trust, or to test that a script works on a fresh Windows.

## Is it there?

```powershell
Test-Path "$env:windir\System32\WindowsSandbox.exe"   # the sandbox itself
Get-Command wsb -ErrorAction SilentlyContinue           # the wsb command line (Windows 11 24H2 and later)
```

- If `WindowsSandbox.exe` is missing, the feature is off. It exists on Windows Pro, Enterprise and Education (not
  Home) and needs virtualization on in the firmware. Turning it on needs administrator rights and a restart, so
  don't do it yourself: give the user the command and ask them to run it.
  `Enable-WindowsOptionalFeature -Online -FeatureName Containers-DisposableClientVM -All`
- Windows runs one sandbox at a time. If one is open, use it or ask the user before you close it: it may be theirs.

## The plan for each run

1. Make a run folder in the workspace, for example `.sandbox/<name>/` with `in/` (what goes in) and `out/` (what
   comes back). Put the script to run in `in/run.ps1`.
2. Share only those folders: `in` read-only, `out` writable. Never share a folder the user didn't name, their
   profile, `.ssh`, or a folder with keys or passwords in it. What the sandbox writes to a writable folder stays on
   this PC, so treat `out/` as untrusted.
3. The script writes its output to `out/` and, as its last step, a marker file such as `out/done.txt` with its
   exit code. Wait for the marker (with a time limit), then read `out/`.
4. Close the sandbox when done, unless the user wants to look at it.

Keep networking off (`Disabled`) unless the job needs the internet.

## With the `wsb` command line (Windows 11 24H2 and later)

```powershell
wsb start --config "<Configuration><Networking>Disabled</Networking></Configuration>"   # prints the sandbox id
wsb list
wsb share --id <id> --host-path C:\path\to\run\in --sandbox-path C:\run\in
wsb share --id <id> --host-path C:\path\to\run\out --sandbox-path C:\run\out --allow-write
wsb exec --id <id> --run-as ExistingLogin --command "powershell -ExecutionPolicy Bypass -File C:\run\in\run.ps1"
wsb stop --id <id>
```

- `exec` returns only the exit code, never the output: that is why the script writes to `out/`.
- `--run-as ExistingLogin` needs the desktop to be signed in; if it fails, run `wsb connect --id <id>` first, or
  use `--run-as System`.
- `--raw` gives JSON; `wsb ip --id <id>` gives its address.

## With a `.wsb` file (any version)

Write a configuration file and open it; the script runs when the desktop signs in.

```xml
<Configuration>
  <Networking>Disabled</Networking>
  <MappedFolders>
    <MappedFolder><HostFolder>C:\path\to\run\in</HostFolder><SandboxFolder>C:\run\in</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>C:\path\to\run\out</HostFolder><SandboxFolder>C:\run\out</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand><Command>powershell -ExecutionPolicy Bypass -File C:\run\in\run.ps1</Command></LogonCommand>
</Configuration>
```

```powershell
Start-Process .\.sandbox\<name>\box.wsb
```

- Host folders must exist and be full paths. Without `SandboxFolder` a folder appears on the sandbox's desktop.
- To close it when the work is done, end `run.ps1` with `shutdown.exe /s /t 0` (after writing the marker).
  Otherwise ask the user to close the window; it asks before it throws everything away.
- Other settings: `MemoryInMB` (at least 2048), `vGPU`, `ClipboardRedirection`, `PrinterRedirection`,
  `AudioInput`, `VideoInput`, `ProtectedClient`: each `Enable`, `Disable` or `Default`.

## A run script that reports back

```powershell
$out = "C:\run\out"
Start-Transcript "$out\log.txt"
try {
    # the work, for example: Start-Process C:\run\in\setup.exe -ArgumentList "/S" -Wait
    $code = 0
} catch {
    $_ | Out-String | Set-Content "$out\error.txt"
    $code = 1
}
Stop-Transcript
Set-Content "$out\done.txt" $code
```

On this PC, wait for `out\done.txt` (check every few seconds, give up after a time that fits the job and say so),
then read `log.txt` and anything else in `out\`. A screenshot of the sandbox isn't needed: report what the files say.
