<#
  Starts the Tally sync and keeps it running: the "Tally Sync" task runs this
  file (install.ps1). It is never replaced by an update: to change it, install
  again by hand.

  Signed updates. When the app offers a newer script, tally-sync.ps1 downloads
  it as tally-sync.new.ps1 (+ .sig) and stops with exit code 10. This file then
  installs it only if all of these hold:
    - the RSA-SHA256 signature verifies against update-key.xml, which was put
      here by hand (the app can pass a release on, but cannot make one);
    - the file's SHA-256 is the signed one and its $ScriptVersion the signed version;
    - that version is higher than the running one (no going back to an old copy);
    - PowerShell can read the file.
  The old copy is kept as tally-sync.prev.ps1. If the new copy stops with an
  error within 30 minutes, the old one is put back and that version is not
  tried again (bad-version.txt). What happened is logged, and tally-sync.ps1
  reports it to the app (update-problem.txt).
#>
$ErrorActionPreference = 'Stop'
$Main = Join-Path $PSScriptRoot 'tally-sync.ps1'
$New = Join-Path $PSScriptRoot 'tally-sync.new.ps1'
$Sig = "$New.sig"
$Prev = Join-Path $PSScriptRoot 'tally-sync.prev.ps1'
$KeyFile = Join-Path $PSScriptRoot 'update-key.xml'
$Dir = Join-Path $env:LOCALAPPDATA 'TallySync'
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$LogFile = Join-Path $Dir 'sync.log'
$BadFile = Join-Path $Dir 'bad-version.txt'
$ProblemFile = Join-Path $Dir 'update-problem.txt'

function Log([string]$Message) {
  Add-Content -Path $LogFile -Value ('{0}  launcher: {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message) -Encoding UTF8
}
function Get-Version([string]$Path) {
  [regex]::Match([IO.File]::ReadAllText($Path), '(?m)^\$ScriptVersion = ''([^'']+)''').Groups[1].Value
}

# Why the downloaded copy must not run, or '' when it may.
function Test-Update {
  if (-not (Test-Path $KeyFile)) { return 'update-key.xml is missing here, so no update can be checked' }
  $signed = Get-Content -Raw $Sig | ConvertFrom-Json
  $bytes = [IO.File]::ReadAllBytes($New)
  $sha = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })
  if ($sha -ne [string]$signed.sha256) { return 'its checksum is not the signed one' }
  $manifest = "tally-sync.ps1`n$([string]$signed.version)`n$sha`n"
  $rsa = New-Object Security.Cryptography.RSACryptoServiceProvider
  $rsa.FromXmlString((Get-Content -Raw $KeyFile))
  $ok = $rsa.VerifyData([Text.Encoding]::ASCII.GetBytes($manifest), [Security.Cryptography.SHA256]::Create(), [Convert]::FromBase64String([string]$signed.signature))
  if (-not $ok) { return 'its signature does not match update-key.xml' }
  $version = Get-Version $New
  if ($version -ne [string]$signed.version) { return "its version ($version) is not the signed one" }
  $running = Get-Version $Main
  if ([string]::CompareOrdinal($version, $running) -le 0) { return "$version is not newer than the running $running" }
  $errors = $null
  [Management.Automation.Language.Parser]::ParseFile($New, [ref]$null, [ref]$errors) | Out-Null
  if ($errors.Count) { return "PowerShell cannot read it ($($errors[0].Message))" }
  return ''
}

function Install-Update {
  $version = ''
  try {
    $version = [string](Get-Content -Raw $Sig | ConvertFrom-Json).version
    $why = Test-Update
  } catch {
    $why = "it could not be checked ($($_.Exception.Message))"
  }
  if ($why) {
    Remove-Item -Force -ErrorAction SilentlyContinue $New, $Sig
    if ($version) { Set-Content -Path $BadFile -Value $version -Encoding ASCII }
    Set-Content -Path $ProblemFile -Value "Update $version refused: $why. Still running $(Get-Version $Main)." -Encoding UTF8
    Log "Update $version refused: $why."
    return $false
  }
  $from = Get-Version $Main
  Copy-Item -Force $Main $Prev
  Move-Item -Force $New $Main
  Remove-Item -Force $Sig
  Log "Updated the script from $from to $version (the old copy is tally-sync.prev.ps1)."
  return $true
}

$env:TALLYSYNC_LAUNCHER = '1'
$installedAt = $null
Log "Started (script $(Get-Version $Main))."
while ($true) {
  if (Test-Path $New) { if (Install-Update) { $installedAt = Get-Date } }
  # A separate process: its error output can't stop this one, and its exit code says what happened.
  $code = (Start-Process powershell.exe -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$Main`"" -WindowStyle Hidden -Wait -PassThru).ExitCode
  if ($code -eq 10) { continue }
  if ($code -eq 11) { Start-Sleep -Seconds 300; continue }
  if ($installedAt -and ((Get-Date) - $installedAt).TotalMinutes -lt 30 -and (Test-Path $Prev)) {
    $bad = Get-Version $Main
    Copy-Item -Force $Prev $Main
    Set-Content -Path $BadFile -Value $bad -Encoding ASCII
    Set-Content -Path $ProblemFile -Value "Update $bad stopped with an error (code $code) soon after it was installed; $(Get-Version $Main) is back." -Encoding UTF8
    Log "Version $bad stopped (code $code) within 30 minutes of installing; put back $(Get-Version $Main)."
    $installedAt = $null
    continue
  }
  $installedAt = $null
  Log "The script stopped (code $code); starting it again in 1 minute."
  Start-Sleep -Seconds 60
}
