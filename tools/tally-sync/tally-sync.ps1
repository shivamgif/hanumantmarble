<#
  Tally -> app sync (Phase 1). Runs on the PC where TallyPrime is open, started
  at logon by the "Tally Sync" scheduled task (install.ps1).

  It only moves bytes: it asks Tally for vouchers (export requests only) and
  sends Tally's raw replies to the app, which reads and checks them. The app
  keeps the cursors; this script asks for them on every push.

  Every 2 minutes:
    1. Company AltVchId (34 ms). Unchanged -> nothing else.
    2. New vouchers by MasterID: ID last+1, +2, ... until 5 misses in a row.
    3. Tally changed more than the new vouchers explain (an edit or delete) ->
       fetch the app's watch list (today's vouchers) again by ID.
    4. A cycle with no new vouchers -> item lines for up to 20 of the year's
       header-only vouchers (the app's backfill list), the same by-ID request,
       sent as a "lines" push. The whole year fills in over a few days.
  At start (the PC is switched off at closing, so this is each morning):
    the header scan (MasterID >= the app's 45-day mark, or AlterID > cursor;
    walks the year, ~23 s) -> roll-call to the app -> fetch what it asks for.
    Then, if Tally's masters changed since the app last stored them (AltMstId),
    the item list (name, group, unit, closing; ~3.4 s, ~4 MB) as an "items" push.
    Then, if a manager asked for one (Settings -> Tally -> Count later), the
    stock read: Tally's closing per godown, one small request per item
    (Batch, CHILDOF the quoted name; ~30 ms each, ~15 minutes for the list),
    pushed 200 items at a time as "stock". Names with a " are skipped and
    reported. A reply slower than 5 s, or any failure, stops the read.
  During the day: in a quiet cycle, the item list again when Tally's masters
    changed, at most once an hour (itemsEveryMinutes), so a new item is
    linkable the day it is made.
  Every push carries $ScriptVersion, this PC's name and the Tally address that
    answered, so Settings -> Tally shows each PC and whether it is online.
  Check-in: at least every 20 minutes, even with nothing to send, including
    "no Tally answering" and "no company open", so a quiet Tally is not taken
    for a PC that is off.
  Updates: when the app offers a newer signed release, it is downloaded beside
    this file and the script stops with exit code 10; run.ps1 checks the
    signature against update-key.xml and installs it (see run.ps1).

  Safety (rules from the 2026-12-08/09 incidents):
    - Export requests only: a body with Import or Execute is refused.
    - 60 s timeout; after a timeout, wait 15 minutes. One request at a time.
    - GET / must answer "TallyPrime Server is Running" within 5 s first.
    - No name is ever put in a TDL formula: filters are plain numbers; the
      company name goes only in SVCURRENTCOMPANY, XML-escaped. The stock read
      puts an item name in CHILDOF only as a quoted string literal (rule 8,
      the shape used for 7,157 items on 12-09), never a name with a quote.
    - Any timeout: check the server screen for a Tally message box.

  tally-sync.ps1            run for ever (the scheduled task)
  tally-sync.ps1 -Once      one cycle including the start check, then stop
  tally-sync.ps1 -Once -DryRun   read Tally, send nothing, print what would be sent
  tally-sync.ps1 -Once -DryRun -ProbeFrom 418290   also fetch new vouchers after that MasterID
  tally-sync.ps1 -Once -DryRun -SaveTo C:\TallyTrial   also save every request and Tally's reply there
  tally-sync.ps1 -DryRun -Request trial.xml -SaveTo C:\TallyTrial
      send only that one export request (e.g. a voucher by ID, or a stock
      request being tried after hours) and save Tally's reply; nothing goes to the app
#>
param([switch]$Once, [switch]$DryRun, [long]$ProbeFrom = 0, [string]$SaveTo = '', [string]$Request = '')

# Bump on every change to this file, and TALLY_SCRIPT_VERSION in lib/tally-display.mjs with it.
$ScriptVersion = '2026-12-11b'
if (($SaveTo -or $Request) -and -not $DryRun) { throw '-SaveTo and -Request are for dry runs only: add -DryRun.' }

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Dir = Join-Path $env:LOCALAPPDATA 'TallySync'
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$Config = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'config.json') | ConvertFrom-Json
$LogFile = Join-Path $Dir 'sync.log'
$StateFile = Join-Path $Dir 'state.json'
$Utf8 = New-Object Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Web

function Log([string]$Message) {
  if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 5MB) { Move-Item -Force $LogFile "$LogFile.1" }
  $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  Add-Content -Path $LogFile -Value $line -Encoding UTF8
  Write-Host $line
}

function Get-Token {
  $file = Join-Path $Dir 'token.dat'
  if (-not (Test-Path $file)) { throw 'No token: run install.ps1 first.' }
  $secure = Get-Content $file | ConvertTo-SecureString
  [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
}

function Esc([string]$Text) { [Security.SecurityElement]::Escape($Text) }

# ---- Tally requests (shapes measured on 2026-12-09) ------------------------

function Req-Companies {
  '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>CoAlt</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="CoAlt" ISMODIFY="No"><TYPE>Company</TYPE><FETCH>Name, GUID, AltVchId, AltMstId, LastVoucherDate, BooksFrom</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
}
function Req-Types([string]$Company) {
  "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VT</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>`$`$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>$(Esc $Company)</SVCURRENTCOMPANY></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME=`"VT`" ISMODIFY=`"No`"><TYPE>VoucherType</TYPE><FETCH>Name, Parent, IsActive</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"
}
function Req-Items([string]$Company) {
  "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>Items</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>`$`$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>$(Esc $Company)</SVCURRENTCOMPANY></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME=`"Items`" ISMODIFY=`"No`"><TYPE>StockItem</TYPE><FETCH>Parent, BaseUnits, MasterID, ClosingBalance</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"
}
function Req-Voucher([string]$Company, [long]$MasterId) {
  $fields = 'Date','VoucherTypeName','VoucherNumber','GUID','MasterID','AlterID','BasicShipVesselNo','PartyLedgerName','AllInventoryEntries','LedgerEntries' | ForEach-Object { "<FETCH>$_</FETCH>" }
  "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Object</TYPE><SUBTYPE>Voucher</SUBTYPE><ID TYPE=`"Name`">ID:$MasterId</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>`$`$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>$(Esc $Company)</SVCURRENTCOMPANY></STATICVARIABLES><FETCHLIST>$($fields -join '')</FETCHLIST></DESC></BODY></ENVELOPE>"
}
# One item's closing per godown. The name only ever as a quoted literal (rule 8);
# a name with a " is never sent (Read-Stock skips it).
function Req-Batch([string]$Company, [string]$Item) {
  if ($Item.Contains('"')) { throw "Refused: item name with a quote: $Item" }
  "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>Bt</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>`$`$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>$(Esc $Company)</SVCURRENTCOMPANY></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME=`"Bt`" ISMODIFY=`"No`"><TYPE>Batch</TYPE><CHILDOF>&quot;$(Esc $Item)&quot;</CHILDOF><FETCH>GodownName, ClosingBalance</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"
}
# Plain number comparisons only (the $AlterID > n shape ran on 12-09 in 23.3 s).
function Req-Scan([string]$Company, $FromMasterId, [long]$AlterCursor) {
  $formula = "`$AlterID &gt; $AlterCursor"
  # Only ">" (proven); ">=" was never tried, and a formula Tally cannot read opens a "Bad formula" box on the server.
  if ($FromMasterId) { $formula = "`$MasterID &gt; $([long]$FromMasterId - 1) OR $formula" }
  "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>Scan</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>`$`$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>$(Esc $Company)</SVCURRENTCOMPANY></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME=`"Scan`" ISMODIFY=`"No`"><TYPE>Voucher</TYPE><FETCH>GUID, MasterID, AlterID, Date, VoucherTypeName, VoucherNumber, CMPGSTIN</FETCH><FILTER>InScan</FILTER></COLLECTION><SYSTEM TYPE=`"Formulae`" NAME=`"InScan`">$formula</SYSTEM></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"
}

# ---- Talking to Tally and to the app ---------------------------------------

# Several PCs may run Tally on the same company (Gold licence). Each cycle uses
# the first one that answers; a PC that timed out rests 15 minutes on its own.
$TallyUrls = @($Config.tallyUrls) + @($Config.tallyUrl) | Where-Object { $_ }
$script:BackoffUntil = @{}
$script:TallyUrl = $null

# -SaveTo: each request and Tally's reply, numbered in the order sent.
$script:Saved = 0
function Save-Reply([string]$Body, [string]$Reply) {
  if (-not $SaveTo) { return }
  New-Item -ItemType Directory -Force -Path $SaveTo | Out-Null
  $script:Saved++
  [IO.File]::WriteAllText((Join-Path $SaveTo ('{0:D4}-request.xml' -f $script:Saved)), $Body, $Utf8)
  [IO.File]::WriteAllText((Join-Path $SaveTo ('{0:D4}-reply.xml' -f $script:Saved)), $Reply, $Utf8)
}

function Invoke-Tally([string]$Body) {
  if ($Body -match '<TALLYREQUEST>\s*(Import|Execute)') { throw 'Refused: only export requests are ever sent to Tally.' }
  if ($Body -notmatch '<TALLYREQUEST>\s*Export\s*</TALLYREQUEST>') { throw 'Refused: the request is not an export request.' }
  $req = [Net.HttpWebRequest]::Create($script:TallyUrl)
  $req.Method = 'POST'
  $req.ContentType = 'text/xml; charset=utf-8'
  $req.Timeout = $Config.timeoutSeconds * 1000
  $req.ReadWriteTimeout = $Config.timeoutSeconds * 1000
  $bytes = $Utf8.GetBytes($Body)
  try {
    $stream = $req.GetRequestStream(); $stream.Write($bytes, 0, $bytes.Length); $stream.Close()
    $res = $req.GetResponse()
    $mem = New-Object IO.MemoryStream
    $res.GetResponseStream().CopyTo($mem); $res.Close()
    $text = $Utf8.GetString($mem.ToArray())
    Save-Reply $Body $text
    return $text
  } catch {
    # .NET method errors arrive wrapped (MethodInvocationException); find the WebException inside.
    $we = $_.Exception
    while ($we -and -not ($we -is [Net.WebException])) { $we = $we.InnerException }
    if ($we -and $we.Status -eq [Net.WebExceptionStatus]::Timeout) {
      $script:BackoffUntil[$script:TallyUrl] = (Get-Date).AddMinutes($Config.backoffMinutes)
      throw "Tally at $($script:TallyUrl) did not answer in $($Config.timeoutSeconds) s. Check that PC's screen for a Tally message box. It rests $($Config.backoffMinutes) minutes."
    }
    throw
  }
}

# Picks the first Tally that answers within 5 s and is not resting after a timeout.
# The first PC that answers AND has a company open. A PC with Tally running but
# no company open is passed over, so another PC can serve. $script:TallyAnswers
# tells "no Tally at all" from "Tally, but no company open anywhere".
function Find-Tally {
  $script:TallyAnswers = $false
  $script:TallyUrl = $null
  foreach ($url in $TallyUrls) {
    if ($script:BackoffUntil[$url] -and (Get-Date) -lt $script:BackoffUntil[$url]) { continue }
    try {
      $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5
      if ($r.Content -notmatch 'TallyPrime Server is Running') { continue }
    } catch { continue }
    $script:TallyUrl = $url
    $script:TallyAnswers = $true
    $companies = @(Read-Companies (Invoke-Tally (Req-Companies)) | Where-Object { $_.Guid })
    if ($companies.Count) { return ,$companies }
  }
  return ,@()
}

# JSON by hand: ConvertTo-Json in Windows PowerShell 5.1 is slow and size-limited
# on multi-MB strings; JavaScriptStringEncode escapes quotes and control bytes.
function ConvertTo-JsonText($Value) {
  if ($null -eq $Value) { return 'null' }
  if ($Value -is [string]) { return '"' + [Web.HttpUtility]::JavaScriptStringEncode($Value) + '"' }
  if ($Value -is [bool]) { if ($Value) { return 'true' } else { return 'false' } }
  if ($Value -is [ValueType]) { return [string]$Value }
  if ($Value -is [Collections.IDictionary]) {
    return '{' + (($Value.Keys | ForEach-Object { '"' + $_ + '":' + (ConvertTo-JsonText $Value[$_]) }) -join ',') + '}'
  }
  if ($Value -is [Collections.IEnumerable]) { return '[' + ((@($Value) | ForEach-Object { ConvertTo-JsonText $_ }) -join ',') + ']' }
  return '"' + [Web.HttpUtility]::JavaScriptStringEncode([string]$Value) + '"'
}

function Send-App($Payload) {
  $Payload.scriptVersion = $ScriptVersion
  # Which PC this is and which Tally answered (null: none), for Settings -> Tally.
  $Payload.pc = $env:COMPUTERNAME
  $Payload.tally = $script:TallyUrl
  $json = ConvertTo-JsonText $Payload
  $raw = $Utf8.GetBytes($json)
  $mem = New-Object IO.MemoryStream
  $gz = New-Object IO.Compression.GZipStream($mem, [IO.Compression.CompressionMode]::Compress)
  $gz.Write($raw, 0, $raw.Length); $gz.Close()
  $body = $mem.ToArray()
  if ($DryRun) {
    Log ("DRY RUN: would send {0} ({1:N0} bytes, {2:N0} gzipped)" -f $Payload.kind, $raw.Length, $body.Length)
    return $null
  }
  $headers = @{ Authorization = "Bearer $script:Token"; 'Content-Encoding' = 'gzip' }
  try {
    # octet-stream, not application/json: Netlify reads a JSON body as text and breaks the gzip bytes.
    $res = Invoke-WebRequest -Uri $Config.appUrl -Method Post -Body $body -Headers $headers -ContentType 'application/octet-stream' -UseBasicParsing -TimeoutSec 120
    return ($Utf8.GetString($res.RawContentStream.ToArray()) | ConvertFrom-Json)
  } catch [Net.WebException] {
    $detail = ''
    if ($_.Exception.Response) { $detail = (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() }
    throw "The app refused the $($Payload.kind) push: $($_.Exception.Message) $detail"
  }
}

# ---- Reading replies (just enough to steer; the app reads them properly) ----

function Read-Companies([string]$Xml) {
  [regex]::Matches($Xml, '(?s)<COMPANY NAME="([^"]*)".*?</COMPANY>') | ForEach-Object {
    $block = $_.Value
    [pscustomobject]@{
      Name = [Net.WebUtility]::HtmlDecode($_.Groups[1].Value)
      Guid = ([regex]::Match($block, '<GUID[^>]*>\s*([^<\s]+)')).Groups[1].Value
      AltVchId = [long]('0' + ([regex]::Match($block, '<ALTVCHID[^>]*>\s*(\d+)')).Groups[1].Value)
      AltMstId = [long]('0' + ([regex]::Match($block, '<ALTMSTID[^>]*>\s*(\d+)')).Groups[1].Value)
    }
  }
}
# The app's series to send; in a dry run, everything (to see what would come).
function Test-Wanted($Cursor, [string]$Xml) { $DryRun -or (@($Cursor.pushTypes) -contains (Get-VoucherType $Xml)) }
function Get-VoucherType([string]$Xml) { [Net.WebUtility]::HtmlDecode(([regex]::Match($Xml, '<VOUCHERTYPENAME>([^<]*)</VOUCHERTYPENAME>')).Groups[1].Value) }
function Test-NotFound([string]$Xml) { $Xml -match 'Could not find Voucher:ID:' }

# ---- State: the app's cursors, plus what this PC saw last -------------------

$script:State = @{ alt = @{}; lastMaster = @{} }
if (Test-Path $StateFile) {
  $saved = Get-Content -Raw $StateFile | ConvertFrom-Json
  foreach ($p in $saved.alt.PSObject.Properties) { $script:State.alt[$p.Name] = [long]$p.Value }
  foreach ($p in $saved.lastMaster.PSObject.Properties) { $script:State.lastMaster[$p.Name] = [long]$p.Value }
}
$script:Cursors = @{}
function Save-State { if (-not $DryRun) { $script:State | ConvertTo-Json -Depth 4 | Set-Content -Encoding UTF8 $StateFile } }
function Use-Reply($Reply) {
  if (-not $Reply) { return }
  if ($Reply.update) { $script:Update = $Reply.update }
  foreach ($c in $Reply.companies) {
    $script:Cursors[$c.guid] = $c
    if ([long]$c.lastMasterId -gt [long]$script:State.lastMaster[$c.guid]) { $script:State.lastMaster[$c.guid] = [long]$c.lastMasterId }
  }
}

function Push-Replies([string]$Guid, [string[]]$Replies, [string]$Kind = 'vouchers') {
  $batch = New-Object Collections.Generic.List[string]
  $size = 0
  foreach ($r in $Replies) {
    if ($batch.Count -ge $Config.batchSize -or ($size + $r.Length) -gt $Config.maxPushChars) {
      Use-Reply (Send-App @{ kind = $Kind; companyGuid = $Guid; replies = $batch.ToArray() })
      $batch.Clear(); $size = 0
    }
    $batch.Add($r); $size += $r.Length
  }
  if ($batch.Count) { Use-Reply (Send-App @{ kind = $Kind; companyGuid = $Guid; replies = $batch.ToArray() }) }
}

# Fetch by MasterID and keep only what the app wants (sales, credit notes,
# transfers, and "Could not find" answers for IDs it is watching).
function Get-Vouchers($Company, [long[]]$Ids, [switch]$KeepMissing) {
  $cur = $script:Cursors[$Company.Guid]
  $out = New-Object Collections.Generic.List[string]
  foreach ($id in $Ids) {
    $xml = Invoke-Tally (Req-Voucher $Company.Name $id)
    if (Test-NotFound $xml) { if ($KeepMissing) { $out.Add($xml) }; continue }
    if (Test-Wanted $cur $xml) { $out.Add($xml) }
  }
  return ,$out.ToArray()
}

function Hello($Companies) {
  if ($DryRun) {
    foreach ($c in $Companies) {
      $types = Invoke-Tally (Req-Types $c.Name)
      Log ("DRY RUN {0}: {1:N0} chars of series" -f $c.Name, $types.Length)
      $script:Cursors[$c.Guid] = [pscustomobject]@{ pushTypes = $null; alterIdCursor = [Math]::Max(0, $c.AltVchId - 50); scanFromMasterId = $null; watch = @() }
      $script:State.lastMaster[$c.Guid] = $ProbeFrom
    }
    $script:LastHello = Get-Date
    return
  }
  $coXml = Invoke-Tally (Req-Companies)
  foreach ($c in $Companies) {
    Use-Reply (Send-App @{ kind = 'hello'; companiesXml = $coXml; companyGuid = $c.Guid; typesXml = (Invoke-Tally (Req-Types $c.Name)) })
  }
  if (-not $Companies) { Use-Reply (Send-App @{ kind = 'hello'; companiesXml = $coXml }) }
  $script:LastHello = Get-Date
}

# Morning check: everything from the app's 45-day mark, plus anything edited.
$script:Checked = @{}
function Start-Check($Company) {
  $cur = $script:Cursors[$Company.Guid]
  if (-not $cur) { return }
  $script:Checked[$Company.Guid] = Get-Date
  $script:Busy = $true
  $from = $cur.scanFromMasterId
  $t0 = Get-Date
  $xml = Invoke-Tally (Req-Scan $Company.Name $from ([long]$cur.alterIdCursor))
  Log ("Start check {0}: scan {1:N1} s, {2:N0} chars" -f $Company.Name, ((Get-Date) - $t0).TotalSeconds, $xml.Length)
  $maxMaster = ([regex]::Matches($xml, '<MASTERID[^>]*>\s*(\d+)') | ForEach-Object { [long]$_.Groups[1].Value } | Measure-Object -Maximum).Maximum
  if ($maxMaster -gt [long]$script:State.lastMaster[$Company.Guid]) { $script:State.lastMaster[$Company.Guid] = [long]$maxMaster }
  $reply = Send-App @{ kind = 'rollcall'; companyGuid = $Company.Guid; fromMasterId = $from; xml = $xml }
  if ($reply) {
    Use-Reply $reply
    Log "Roll-call: $($reply.missing) missing from Tally, $(@($reply.refetch).Count) to fetch"
    if (@($reply.refetch).Count) { Push-Replies $Company.Guid (Get-Vouchers $Company @($reply.refetch)) }
  }
  Send-Items $Company
  if ($cur.stockRead) { Read-Stock $Company ([long]$cur.stockRead) }
}

# The stock read a manager asked for (at start-up only, before staff begin).
function Read-Stock($Company, [long]$ReadId) {
  $script:Busy = $true
  $send = { param($extra) $p = @{ kind = 'stock'; companyGuid = $Company.Guid; readId = $ReadId }; foreach ($k in $extra.Keys) { $p[$k] = $extra[$k] }; Use-Reply (Send-App $p) }
  try { & $send @{ event = 'start'; altVchId = $Company.AltVchId } } catch { Log "Stock read $ReadId not started: $($_.Exception.Message)"; return }
  $t0 = Get-Date
  $names = @([regex]::Matches((Invoke-Tally (Req-Items $Company.Name)), '<STOCKITEM NAME="([^"]*)"') | ForEach-Object { [Net.WebUtility]::HtmlDecode($_.Groups[1].Value) })
  $skipped = @($names | Where-Object { $_.Contains('"') })
  $batch = New-Object Collections.Generic.List[object]
  $read = 0; $note = $null; $tallyFailed = $false
  foreach ($name in $names) {
    if ($name.Contains('"')) { continue }
    $s = Get-Date
    try { $xml = Invoke-Tally (Req-Batch $Company.Name $name) } catch { $note = "Stopped at $name : $($_.Exception.Message)"; $tallyFailed = $true; break }
    $secs = ((Get-Date) - $s).TotalSeconds
    if ($secs -gt 5) { $note = ("Stopped at {0}: Tally took {1:N1} s. Check the server screen for a Tally message box." -f $name, $secs); break }
    $batch.Add(@{ item = $name; xml = $xml }); $read++
    if ($batch.Count -ge 200) { & $send @{ event = 'lines'; replies = $batch.ToArray() }; $batch.Clear() }
    Start-Sleep -Milliseconds 80
  }
  if ($batch.Count) { & $send @{ event = 'lines'; replies = $batch.ToArray() } }
  # Tally's voucher counter again: a change means Tally was edited while it read.
  $after = $null
  if (-not $tallyFailed) { $after = (Read-Companies (Invoke-Tally (Req-Companies)) | Where-Object { $_.Guid -eq $Company.Guid }).AltVchId }
  $event = 'done'; if ($note) { $event = 'stopped' }
  & $send @{ event = $event; altVchId = $after; itemsRead = $read; skipped = $skipped; note = $note }
  Log ("Stock read {0}: {1} of {2} items in {3:N0} s, {4} skipped{5}" -f $ReadId, $read, $names.Count, ((Get-Date) - $t0).TotalSeconds, $skipped.Count, $(if ($note) { ". $note" } else { '' }))
}

# Tally's item list, for linking items to app products: at start, and in a
# quiet cycle at most once an hour; only when Tally's masters changed since the
# app stored the list (new customer ledgers change them too, hence the hour).
$script:ItemsSentAt = @{}
$ItemsEvery = 60
if ($null -ne $Config.itemsEveryMinutes) { $ItemsEvery = [int]$Config.itemsEveryMinutes }
function Send-Items($Company) {
  $cur = $script:Cursors[$Company.Guid]
  if (-not $DryRun -and ($Company.AltMstId -le 0 -or [long]$cur.itemsAltMstId -eq $Company.AltMstId)) { return }
  $script:ItemsSentAt[$Company.Guid] = Get-Date
  $t0 = Get-Date
  $xml = Invoke-Tally (Req-Items $Company.Name)
  Log ("Item list {0}: {1:N1} s, {2:N0} chars" -f $Company.Name, ((Get-Date) - $t0).TotalSeconds, $xml.Length)
  $reply = Send-App @{ kind = 'items'; companyGuid = $Company.Guid; altMstId = $Company.AltMstId; xml = $xml }
  if ($reply) { Use-Reply $reply; Log "Item list stored: $($reply.counts.items) items, $($reply.counts.gone) no longer in Tally" }
}

function Sync-Company($Company) {
  $guid = $Company.Guid
  $before = [long]$script:State.alt[$guid]
  if ($Company.AltVchId -eq $before) { return }
  $cur = $script:Cursors[$guid]
  $last = [long]$script:State.lastMaster[$guid]
  # No MasterID to probe from yet (a new connection): find new vouchers with one more scan.
  if ($last -le 0 -and ($null -eq $script:Checked[$guid] -or ((Get-Date) - $script:Checked[$guid]).TotalMinutes -ge 10)) { Start-Check $Company; $last = [long]$script:State.lastMaster[$guid] }

  # New vouchers: MasterIDs are one counter for every voucher type; deletes leave holes.
  $found = New-Object Collections.Generic.List[string]
  $seen = 0; $misses = 0; $id = $last
  while ($last -gt 0 -and $misses -lt $Config.probeMisses) {
    $id++
    $xml = Invoke-Tally (Req-Voucher $Company.Name $id)
    if (Test-NotFound $xml) { $misses++; continue }
    $misses = 0; $seen++
    $script:State.lastMaster[$guid] = $id
    if (Test-Wanted $cur $xml) { $found.Add($xml) }
  }
  if ($found.Count) { Push-Replies $guid $found.ToArray() }
  if ($seen) { $script:Busy = $true }

  # Tally changed more than the new vouchers explain: an edit or a delete.
  if ($before -gt 0 -and ($Company.AltVchId - $before) -gt $seen -and @($cur.watch).Count) {
    Push-Replies $guid (Get-Vouchers $Company @($script:Cursors[$guid].watch) -KeepMissing)
  }
  Log ("{0}: AltVchId {1} -> {2}, {3} new, {4} sent" -f $Company.Name, $before, $Company.AltVchId, $seen, $found.Count)
  $script:State.alt[$guid] = $Company.AltVchId
  Save-State
}

# Item lines for the year's header-only vouchers, a few per idle cycle. The
# same small by-ID request as new vouchers, one at a time, taking turns across
# every listed PC that has this company open, so no one PC carries the load. A
# PC that times out rests 15 minutes and drops out of the turn; the rest go on.
$PerCycle = 20
if ($null -ne $Config.backfillPerCycle) { $PerCycle = [int]$Config.backfillPerCycle }
# The listed PCs that answer, are not resting, and have this company open.
function Find-Pcs($Company) {
  $keep = $script:TallyUrl
  $pcs = New-Object Collections.Generic.List[string]
  foreach ($url in $TallyUrls) {
    if ($script:BackoffUntil[$url] -and (Get-Date) -lt $script:BackoffUntil[$url]) { continue }
    try {
      $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5
      if ($r.Content -notmatch 'TallyPrime Server is Running') { continue }
      $script:TallyUrl = $url
      if (@(Read-Companies (Invoke-Tally (Req-Companies)) | Where-Object { $_.Guid -eq $Company.Guid }).Count) { $pcs.Add($url) }
    } catch { continue }
  }
  $script:TallyUrl = $keep
  return ,$pcs
}
function Fill-Lines($Company) {
  $ids = @($script:Cursors[$Company.Guid].backfill) | Select-Object -First $PerCycle
  if (-not $ids) { return }
  $pcs = Find-Pcs $Company
  if (-not $pcs.Count) { return }
  $keep = $script:TallyUrl
  $n = $pcs.Count
  $replies = New-Object Collections.Generic.List[string]
  $i = 0
  foreach ($id in $ids) {
    if (-not $pcs.Count) { break }
    $script:TallyUrl = $pcs[$i % $pcs.Count]
    try { $replies.Add((Invoke-Tally (Req-Voucher $Company.Name ([long]$id)))); $i++ }
    catch { Log "Older voucher $id from $($script:TallyUrl): $($_.Exception.Message)"; [void]$pcs.Remove($script:TallyUrl) }
  }
  $script:TallyUrl = $keep
  if (-not $replies.Count) { return }
  Push-Replies $Company.Guid $replies.ToArray() 'lines'
  Log ("{0}: item lines fetched for {1} older vouchers across {2} PC(s)" -f $Company.Name, $replies.Count, $n)
}

# ---- The loop ----------------------------------------------------------------

if (-not $DryRun) { $script:Token = Get-Token }

# -Request: one export request from a file, its reply saved; then stop.
if ($Request) {
  $body = [IO.File]::ReadAllText((Resolve-Path $Request), $Utf8)
  Find-Tally | Out-Null
  if (-not $script:TallyAnswers) { Log 'No Tally is answering: nothing sent.'; return }
  if (-not $SaveTo) { $SaveTo = Split-Path -Parent (Resolve-Path $Request) }
  $t0 = Get-Date
  $reply = Invoke-Tally $body
  Log ("Request {0}: {1:N1} s, {2:N0} chars; saved in {3}" -f $Request, ((Get-Date) - $t0).TotalSeconds, $reply.Length, $SaveTo)
  return
}

# ---- Signed updates (run.ps1 checks and installs them) ------------------------

# The app offers a newer release in its replies. Download it beside this file
# and stop with code 10: run.ps1 installs it only if the signature verifies
# against update-key.xml, then starts the new copy (or keeps this one).
$BadFile = Join-Path $Dir 'bad-version.txt'
$ProblemFile = Join-Path $Dir 'update-problem.txt'
$script:Update = $null
$script:ToldNoLauncher = $false
function Get-Update {
  $v = [string]$script:Update.version
  $script:Update = $null
  if ($DryRun -or $Once -or [string]::CompareOrdinal($v, $ScriptVersion) -le 0) { return $false }
  if ((Test-Path $BadFile) -and (Get-Content -Raw $BadFile).Trim() -eq $v) { return $false }
  if ($env:TALLYSYNC_LAUNCHER -ne '1') {
    if (-not $script:ToldNoLauncher) {
      $script:ToldNoLauncher = $true
      Log "Version $v is available, but this copy was not started by run.ps1, so it cannot update itself. Run install.ps1 again."
      Use-Reply (Send-App @{ kind = 'error'; message = "Version $v is available, but this PC's task does not start run.ps1, so it cannot update itself: run install.ps1 again." })
    }
    return $false
  }
  $r = Send-App @{ kind = 'update' }
  if (-not $r -or [string]$r.version -ne $v -or -not $r.script) { Log "The app did not send version $v."; return $false }
  $new = Join-Path $PSScriptRoot 'tally-sync.new.ps1'
  [IO.File]::WriteAllBytes($new, [Convert]::FromBase64String([string]$r.script))
  [IO.File]::WriteAllText("$new.sig", (ConvertTo-JsonText @{ version = [string]$r.version; sha256 = [string]$r.sha256; signature = [string]$r.signature }), $Utf8)
  Log "Downloaded version $v; stopping so run.ps1 can check and install it."
  return $true
}

# One copy per PC: a second one (say, left over from a stopped task) stops at once.
if (-not $Once -and -not $DryRun) {
  $script:Mutex = New-Object Threading.Mutex($false, 'Local\TallySync')
  try { $owned = $script:Mutex.WaitOne(0) } catch { $owned = $true }
  if (-not $owned) { Log 'Another copy of the sync is running on this PC; this one stops.'; exit 11 }
}

# Check in at least this often, so the app can tell a quiet Tally from a PC that is off.
$CheckInMinutes = 20
$script:LastHello = [datetime]::MinValue
$lastReport = [datetime]::MinValue
Log "Tally sync started (script $ScriptVersion)$(if ($DryRun) { ' (dry run: nothing is sent)' })"
if ((Test-Path $ProblemFile) -and -not $DryRun) {
  try {
    $problem = (Get-Content -Raw $ProblemFile).Trim()
    Use-Reply (Send-App @{ kind = 'error'; message = $problem })
    Remove-Item -Force $ProblemFile
  } catch { Log "Could not report the update problem to the app: $($_.Exception.Message)" }
}

while ($true) {
  $script:Busy = $false
  try {
    $companies = Find-Tally
    if (-not $script:TallyAnswers) {
      Log 'No Tally is answering (or all are resting after a timeout); skipping this cycle.'
      if (((Get-Date) - $lastReport).TotalMinutes -ge $CheckInMinutes) {
        Use-Reply (Send-App @{ kind = 'error'; message = "No Tally is answering at $($TallyUrls -join ', '). Is Tally open, with its server (port 9000) on?" })
        $lastReport = Get-Date
      }
    } else {
      if (-not $companies.Count) {
        if (((Get-Date) - $lastReport).TotalMinutes -ge $CheckInMinutes) {
          Log 'No company is open in Tally.'
          Use-Reply (Send-App @{ kind = 'error'; message = 'No company is open in Tally (on any of the listed PCs).'; companyOpen = $false })
          $lastReport = Get-Date
        }
      } else {
        $unknown = @($companies | Where-Object { -not $script:Cursors.ContainsKey($_.Guid) })
        if ($unknown.Count -or ((Get-Date) - $script:LastHello).TotalMinutes -ge $CheckInMinutes) { Hello $companies }
        foreach ($c in $companies) {
          if (-not $script:Cursors[$c.Guid]) { continue }
          if (-not $script:Checked.ContainsKey($c.Guid)) { Start-Check $c }
          Sync-Company $c
        }
        if (-not $script:Busy -and $ItemsEvery -gt 0) {
          foreach ($c in $companies) {
            $sent = $script:ItemsSentAt[$c.Guid]
            if ($script:Cursors[$c.Guid] -and (-not $sent -or ((Get-Date) - $sent).TotalMinutes -ge $ItemsEvery)) { Send-Items $c }
          }
        }
        if (-not $script:Busy -and $PerCycle -gt 0) {
          foreach ($c in $companies) { if ($script:Cursors[$c.Guid]) { Fill-Lines $c } }
        }
        Save-State
      }
    }
    if ($script:Update -and -not $script:Busy) { if (Get-Update) { Save-State; exit 10 } }
  } catch {
    Log "Problem: $($_.Exception.Message)"
    try { Use-Reply (Send-App @{ kind = 'error'; message = "$($_.Exception.Message)" }) } catch { Log "Could not report it to the app: $($_.Exception.Message)" }
  }
  if ($Once) { break }
  Start-Sleep -Seconds $Config.intervalSeconds
}
