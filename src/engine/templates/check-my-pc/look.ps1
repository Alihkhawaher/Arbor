# Looks at this PC and prints a table. Changes nothing, sends nothing, needs no administrator.
# With -Faults: the last blue screens, hardware errors and hard ends, one by one.
# For Windows PowerShell 5.1, which every Windows 10 and 11 has, and for PowerShell 7. Only ASCII in here: 5.1 reads it as ANSI.
param([switch]$Faults)
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
# Else dates are the Hijri calendar's on a PC set to Saudi Arabia.
[Threading.Thread]::CurrentThread.CurrentCulture = [Globalization.CultureInfo]::InvariantCulture
$began = Get-Date

if ($Faults) {
    $kinds = 'disk', 'Microsoft-Windows-WHEA-Logger', 'Microsoft-Windows-WER-SystemErrorReporting', 'Microsoft-Windows-Kernel-Power'
    Get-WinEvent -FilterHashtable @{ LogName = 'System'; Level = 1, 2, 3; ProviderName = $kinds; StartTime = $began.AddDays(-90) } -MaxEvents 25 |
        ForEach-Object { '{0:yyyy-MM-dd HH:mm}  {1} {2}  {3}' -f $_.TimeCreated, $_.ProviderName, $_.Id, ($_.Message -replace '\s+', ' ') }
    return
}

function Row([string]$code, [string]$what, $fine, [string]$now) {
    $mark = if ($null -eq $fine) { 'info' } elseif ($fine) { 'ok' } else { 'LOOK' }
    '{0,-4} {1,-4} {2,-30} {3}' -f $mark, $code, $what, $now
}
function Part([string]$name) { ''; "== $name" }
function App([string]$name) { (Get-Command $name -CommandType Application | Select-Object -First 1).Source }
function Reg([string]$key, [string]$value) { (Get-ItemProperty -LiteralPath $key -Name $value).$value }
function GB($bytes) { '{0:N1} GB' -f ($bytes / 1GB) }
# The first line a program says, or nothing when it takes too long.
function Said([string]$program, [string]$arguments) {
    $how = New-Object Diagnostics.ProcessStartInfo $program, $arguments
    $how.UseShellExecute = $false; $how.CreateNoWindow = $true
    $how.RedirectStandardOutput = $true; $how.RedirectStandardError = $true
    $one = [Diagnostics.Process]::Start($how)
    if (-not $one) { return }
    $text = $one.StandardOutput.ReadLineAsync()
    if ($text.Wait(4000)) { $text.Result } else { $one.Kill() }
}

$windows = Get-CimInstance Win32_OperatingSystem
$build = [int]$windows.BuildNumber

Part 'Speed'
$busy = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
Row 'S1' 'Processor in use' $(if ($null -ne $busy) { $busy -lt 50 }) "$(if ($null -ne $busy) { "$busy % just now" } else { 'not known' }), $env:NUMBER_OF_PROCESSORS threads"
$all = $windows.TotalVisibleMemorySize * 1KB; $free = $windows.FreePhysicalMemory * 1KB
Row 'S2' 'Memory' ($free / $all -gt 0.15) "$(GB $free) free of $(GB $all)"
$most = Get-Process | Group-Object ProcessName | ForEach-Object {
    [pscustomobject]@{ Name = $_.Name; Count = $_.Count; Memory = ($_.Group | Measure-Object WorkingSet64 -Sum).Sum; Cpu = ($_.Group | Measure-Object CPU -Sum).Sum }
}
Row 'S3' 'Most memory' $null (($most | Sort-Object Memory -Descending | Select-Object -First 5 | ForEach-Object { "$($_.Name) x$($_.Count) $(GB $_.Memory)" }) -join ', ')
Row 'S4' 'Most processor time' $null (($most | Sort-Object Cpu -Descending | Select-Object -First 5 | ForEach-Object { "$($_.Name) {0:N0} min" -f ($_.Cpu / 60) }) -join ', ')
$days = ((Get-Date) - $windows.LastBootUpTime).TotalDays
Row 'S5' 'Since the last restart' ($days -lt 14) ('{0:N1} days' -f $days)
$waits = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') -or
    (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')
Row 'S6' 'Windows waits for a restart' (-not $waits) $(if ($waits) { 'yes, for an update' } else { 'no' })
$plan = [regex]::Match((Said 'powercfg.exe' '-getactivescheme'), '[0-9a-f]{8}-[0-9a-f-]{27}').Value
$plans = @{ '381b4222-f694-41f0-9685-ff5bb260df2e' = 'balanced'; '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c' = 'high performance'; 'a1841308-3541-4fab-bc81-f71556f20b4a' = 'power saver' }
Row 'S7' 'Power plan' ($plans[$plan] -ne 'power saver') $(if ($plans[$plan]) { $plans[$plan] } else { 'one of its own' })
$approved = 'Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved'
$starts = foreach ($one in @('HKCU:', 'Run', 'Run'), @('HKLM:', 'Run', 'Run'), @('HKLM:', 'WOW6432Node', 'Run32')) {
    $key = if ($one[1] -eq 'Run') { "$($one[0])\Software\Microsoft\Windows\CurrentVersion\Run" } else { "$($one[0])\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run" }
    $state = Get-ItemProperty -LiteralPath "$($one[0])\$approved\$($one[2])"
    foreach ($name in (Get-Item -LiteralPath $key).Property) { if (-not $state.$name -or $state.$name[0] % 2 -eq 0) { $name } }
}
$folders = [Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('CommonStartup')
$starts = @($starts) + @(Get-ChildItem -LiteralPath $folders -File | Where-Object Name -ne 'desktop.ini' | ForEach-Object BaseName) | Where-Object { $_ }
Row 'S8' 'Start with Windows' (@($starts).Count -le 8) "$(@($starts).Count): $($starts -join ', ')"
$pca = Get-CimInstance Win32_Service -Filter "Name='PcaSvc'"
$held = if ($pca.ProcessId) { (Get-Process -Id $pca.ProcessId).WorkingSet64 }
Row 'S9' 'Program Compatibility Assist.' ($pca.StartMode -eq 'Disabled' -or $held -lt 300MB) "$($pca.StartMode), $($pca.State)$(if ($held) { ', ' + (GB $held) })"

Part 'Drives'
foreach ($disk in Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3') {
    Row 'D1' "Room on $($disk.DeviceID)" ($disk.FreeSpace -gt 20GB -or $disk.FreeSpace / $disk.Size -gt 0.15) "$(GB $disk.FreeSpace) free of $(GB $disk.Size)"
}
foreach ($disk in Get-PhysicalDisk) { Row 'D2' 'Health' ($disk.HealthStatus -in 'Healthy', 0) "$($disk.FriendlyName): $($disk.HealthStatus), $($disk.MediaType)" }
$sum = 0; $files = 0; $until = (Get-Date).AddSeconds(4); $cut = ''
$left = New-Object Collections.Queue; $left.Enqueue((New-Object IO.DirectoryInfo $env:TEMP))
while ($left.Count) {
    if ((Get-Date) -gt $until) { $cut = 'more than '; break }
    foreach ($one in $left.Dequeue().EnumerateFileSystemInfos()) {
        if ($one -is [IO.FileInfo]) { $sum += $one.Length; $files++ }
        elseif (-not ($one.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $left.Enqueue($one) }
    }
}
Row 'D3' 'Temporary files' ($sum -lt 10GB) "$cut$(GB $sum) in $files files"

Part 'Windows'
$name = "$($windows.Caption) $(Reg 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' 'DisplayVersion'), build $build"
# Servers and the editions for ten years have ends of their own.
$long = $windows.ProductType -ne 1 -or (Reg 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' 'EditionID') -like '*EnterpriseS*'
Row 'W1' 'Version' $(if ($build -ge 22000 -or $long) { $null } else { $false }) $name
$last = (Get-HotFix | Where-Object InstalledOn | Sort-Object InstalledOn | Select-Object -Last 1).InstalledOn
Row 'W2' 'Last update' $(if ($last) { $last -gt (Get-Date).AddDays(-60) }) $(if ($last) { $last.ToString('yyyy-MM-dd') } else { 'not known' })
$guard = Get-MpComputerStatus
$known = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct)
$others = @($known | ForEach-Object displayName | Select-Object -Unique) -join ', '
# Of productState: 0x1000 is on, 0x10 an old list.
$on = @($known | Where-Object { $_.displayName -ne 'Windows Defender' -and $_.productState -band 0x1000 })
$safe = if ($guard.RealTimeProtectionEnabled) { $guard.AntivirusSignatureAge -le 7 } elseif ($on) { -not ($on | Where-Object { $_.productState -band 0x10 }) } elseif ($long) { $null } else { $false }
Row 'W3' 'Protection against viruses' $safe "$others; Defender on: $([bool]$guard.RealTimeProtectionEnabled), its list $($guard.AntivirusSignatureAge) days old"
$broken = @(Get-CimInstance Win32_PnPEntity -Filter 'ConfigManagerErrorCode<>0 AND ConfigManagerErrorCode<>22 AND ConfigManagerErrorCode<>45')
Row 'W4' 'Devices with a fault' ($broken.Count -eq 0) $(if ($broken) { ($broken | Select-Object -First 4 | ForEach-Object { "$($_.Name) (code $($_.ConfigManagerErrorCode))" }) -join ', ' } else { 'none' })
$since = (Get-Date).AddDays(-30)
# Not $faults: that is the switch above, which makes a yes or no of it.
$found = foreach ($one in @('disk', 7, 'bad blocks'), @('disk', 153, 'drive asked again'), @('Microsoft-Windows-WHEA-Logger', 0, 'hardware errors'),
    @('Microsoft-Windows-WER-SystemErrorReporting', 1001, 'blue screens'), @('Microsoft-Windows-Kernel-Power', 41, 'ended without a shutdown')) {
    $which = @{ LogName = 'System'; ProviderName = $one[0]; StartTime = $since }
    if ($one[1]) { $which.Id = $one[1] } else { $which.Level = 1, 2, 3 }
    $count = @(Get-WinEvent -FilterHashtable $which -MaxEvents 500).Count
    if ($count) { "$($one[2]): $count" }
}
Row 'W5' 'Faults in 30 days' (-not $found) $(if ($found) { $found -join ', ' } else { 'none' })
foreach ($card in Get-CimInstance Win32_VideoController | Where-Object PNPDeviceID -like 'PCI*') {
    Row 'W6' 'Graphics' $null "$($card.Name), driver $($card.DriverVersion) of $($card.DriverDate.ToString('yyyy-MM-dd'))$(if ($card.CurrentRefreshRate) { ", screen at $($card.CurrentRefreshRate) Hz" })"
}

Part 'Coding'
$git = App 'git.exe'
if (-not $git) { $git = @("$env:ProgramFiles\Git\cmd\git.exe", "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe") | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1 }
Row 'C1' 'Git' ([bool]$git) $(if ($git) { Said $git '--version' } else { 'missing' })
if ($git) {
    # git.exe is in cmd, bin or mingw64\bin of Git's folder.
    $bash = $false; $folder = Split-Path $git
    foreach ($up in 1..2) { $folder = Split-Path $folder; $bash = $bash -or (Test-Path -LiteralPath "$folder\bin\bash.exe") }
    Row 'C2' 'Git Bash' $bash $(if ($bash) { 'there' } else { 'missing' })
    $long = Said $git 'config --global core.longpaths'
    Row 'C3' 'Git: long paths' ($long -eq 'true') $(if ($long) { $long } else { 'not set' })
    $who = [bool](Said $git 'config --global user.name') -and [bool](Said $git 'config --global user.email')
    Row 'C4' 'Git: name and email' $who $(if ($who) { 'set' } else { 'not set' })
}
$long = Reg 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' 'LongPathsEnabled'
Row 'C5' 'Windows: long paths' ($long -eq 1) $(if ($long -eq 1) { 'on' } else { 'off' })
$python, $python3 = (App 'python.exe'), (App 'python3.exe')
$store = [bool](Get-ChildItem -LiteralPath "$env:LOCALAPPDATA\Packages" -Filter 'PythonSoftwareFoundation.Python*')
$real, $real3 = $python, $python3 | ForEach-Object { $_ -and ($store -or $_ -notlike '*\WindowsApps\*') }
Row 'C6' 'Python' ([bool]$real) $(if ($real) { Said $python '--version' } elseif ($python) { "only the Store's placeholder" } else { 'missing' })
$utf = [Environment]::GetEnvironmentVariable('PYTHONUTF8', 'User')
if ($real) {
    Row 'C7' 'Python writes UTF-8' ($utf -eq '1') $(if ($utf) { "PYTHONUTF8=$utf" } else { 'not set' })
    Row 'C11' 'Python also as python3' $real3 $(if ($real3) { Said $python3 '--version' } elseif ($python3) { "only the Store's placeholder" } else { 'missing' })
}
$node = App 'node.exe'
Row 'C8' 'Node.js' ([bool]$node) $(if ($node) { Said $node '--version' } else { 'missing' })
$gh = App 'gh.exe'
Row 'C9' 'GitHub command line' ([bool]$gh) $(if ($gh) { Said $gh '--version' } else { 'missing' })
$winget = App 'winget.exe'
Row 'C10' 'winget, installs programs' ([bool]$winget) $(if ($winget) { Said $winget '--version' } else { 'missing' })

''
'Looked for {0:N0} seconds. LOOK is worth a look, not always a fault: GUIDE.md says what each means.' -f ((Get-Date) - $began).TotalSeconds
