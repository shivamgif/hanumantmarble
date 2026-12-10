<#
  Installs the Tally sync on the PC where TallyPrime runs. Run it as the
  Windows user who opens Tally (not as administrator):

    powershell -ExecutionPolicy Bypass -File install.ps1             install / update the key
    powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall  remove it

  1. Keeps the key from Settings -> Tally -> New connection, encrypted for this
     Windows user (DPAPI): no other user or PC can read it.
  2. Checks Tally answers and a company is open, then runs one dry cycle.
  3. Registers the "Tally Sync" task: starts run.ps1 at logon, hidden, restarts
     every 5 minutes if it stops. run.ps1 runs tally-sync.ps1 and installs
     signed updates (only with update-key.xml in this folder).
#>
param([switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$Dir = Join-Path $env:LOCALAPPDATA 'TallySync'
$TaskName = 'Tally Sync'

if ($Uninstall) {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $Dir 'token.dat')
  Write-Host 'Removed the task and the key. Logs stay in' $Dir
  return
}

if ($PSVersionTable.PSVersion.Major -lt 5) { throw 'Needs Windows PowerShell 5.1 or later.' }
$config = Join-Path $PSScriptRoot 'config.json'
if (-not (Test-Path $config)) {
  Copy-Item (Join-Path $PSScriptRoot 'config.example.json') $config
  throw "Made config.json: put the app address in appUrl, then run install.ps1 again."
}
$settings = Get-Content -Raw $config | ConvertFrom-Json
if ($settings.appUrl -match 'YOUR-APP-ADDRESS') { throw 'Put the app address in appUrl in config.json first.' }

New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$key = Read-Host -AsSecureString 'Paste the key from Settings -> Tally (starts with tsk_)'
$plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($key))
if ($plain -notmatch '^tsk_[A-Za-z0-9_-]{32,}$') { throw 'That does not look like a key from Settings -> Tally.' }
$key | ConvertFrom-SecureString | Set-Content (Join-Path $Dir 'token.dat')
Write-Host 'Key saved for this Windows user.'

$answering = @(@($settings.tallyUrls) + @($settings.tallyUrl) | Where-Object { $_ } | Where-Object {
  try { (Invoke-WebRequest -Uri $_ -UseBasicParsing -TimeoutSec 5).Content -match 'TallyPrime Server is Running' } catch { $false }
})
if (-not $answering.Count) { throw 'No Tally in tallyUrls is answering. Open Tally and turn on its server (port 9000), then run this again.' }
Write-Host "Tally answers at: $($answering -join ', ')"
Write-Host 'One dry cycle (reads Tally, sends nothing):'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'tally-sync.ps1') -Once -DryRun
if ((Read-Host 'Did the dry cycle show the company and no "Problem" line? Type Y to install') -ne 'Y') {
  Write-Host 'Not installed. The key is saved; fix the problem and run install.ps1 again.'
  return
}

if (Test-Path (Join-Path $PSScriptRoot 'update-key.xml')) {
  Write-Host 'update-key.xml found: this PC will install signed updates by itself.'
} else {
  Write-Host 'No update-key.xml in this folder: updates will be refused until it is copied here.'
}
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$(Join-Path $PSScriptRoot 'run.ps1')`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$options = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 5) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
# A reinstall: stop the running copy first (it holds the one-per-PC lock).
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
  Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match '(tally-sync|run)\.ps1' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $options -Force | Out-Null
} catch {
  throw "Windows would not create the task ($($_.Exception.Message)). Right-click Windows PowerShell -> Run as administrator, signed in as this same Windows user, and run install.ps1 again."
}
Start-ScheduledTask -TaskName $TaskName
Write-Host "Installed. The task '$TaskName' is running; its log is $Dir\sync.log. Check Settings -> Tally in the app."
