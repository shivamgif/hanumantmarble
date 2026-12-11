# Tally sync: install on the Tally PC

The script reads new sales, credit notes and transfers from TallyPrime every two minutes and sends them to the app. It only reads from Tally and never writes to it. In this phase the app stores and checks the vouchers; stock does not change.

## Before you start

- TallyPrime is open on this PC with the company loaded. Its server is on: F1 Help → Settings → Connectivity → "TallyPrime acts as: Server", port 9000.
- In the app, as an admin or manager, go to Settings → Tally → New connection. Pick the business and press **Make key**. Copy the key: it is shown only once.
- Copy this folder (`tally-sync`) to the PC, for example to `C:\TallySync`. Check it has `update-key.xml`: without it the PC can't install updates by itself.

## Install (about 5 minutes, after office hours)

1. Copy `config.example.json` to `config.json`. Set `appUrl` to the app's address followed by `/api/stock/tally-sync`.
   In `tallyUrls`, list every PC whose Tally can answer, in the order to try them (Gold licence: each PC with the company open and F1 → Settings → Connectivity → "acts as: Both", port 9000). Put a PC that staff don't bill on first, so a stuck request never holds up the server PC. Example: `["http://192.168.1.20:9000", "http://192.168.1.9:9000"]`. Every PC can use port 9000: the address tells them apart (a different port is only needed for two Tallys on the same PC). On each other PC: give it a fixed address (a reservation in the router), and allow it through Windows Firewall: run `New-NetFirewallRule -DisplayName "Tally 9000" -Direction Inbound -Protocol TCP -LocalPort 9000 -RemoteAddress <this server PC's address> -Action Allow` as administrator. A PC whose Tally is running with no company open is passed over.
2. Open Windows PowerShell signed in as the Windows user who runs Tally (as administrator only if the installer asks for it) and run:
   `powershell -ExecutionPolicy Bypass -File C:\TallySync\install.ps1`
3. Paste the key when asked.
4. Watch the dry cycle. It should report the company, its series and the start check (about 25 s). If it says Tally did not answer, look at the Tally screen for a message box, close it, and run again.
5. In the app, Settings → Tally should show the PC as **Online**, with its Windows name and the Tally address that answered, within two minutes. It will ask you to confirm the company and its series.

## Every day

- The task starts when this Windows user logs on. The first thing it does is the start check (about 25 s, before staff begin).
- Log: `%LOCALAPPDATA%\TallySync\sync.log`.
- The script checks in at least every 20 minutes, even when Tally is quiet. Settings → Tally shows each PC as Online (seen in the last 25 minutes), Quiet (the last hour) or Offline, how many are online, and whether Tally answers it. Approvers get a notification (10:00–20:00) when a PC goes quiet, no Tally answers it, or no company is open.
- Older invoices' items: in a quiet cycle (no new vouchers) the script fetches the item lines of up to `backfillPerCycle` (default 20, at most 100) of the year's older invoices, newest first, with the same small request it uses for new ones. The requests take turns across every PC in `tallyUrls` that has the company open, so with 3 PCs and 60 a cycle each PC answers about 20; a PC that times out rests 15 minutes and the others carry on. The log says "item lines fetched for 60 older vouchers across 3 PC(s)". If staff notice Tally slowing, lower it. To pause it, set `"backfillPerCycle": 0` in `config.json`.

- Item list: sent at the start check, and again during the day (in a quiet cycle, at most once an hour) when Tally's masters changed, so a new item can be linked the day it is made. `"itemsEveryMinutes": 0` in `config.json` keeps it to the start check.
- Settings → Tally shows which copy of the script the PC runs.

## Updates (by themselves, signed)

The task runs `run.ps1`, which runs `tally-sync.ps1`. When the app has a newer signed copy, the script downloads it and `run.ps1` installs it only if:

- its signature matches `update-key.xml` in this folder (only the person holding the signing key and its passphrase can sign; the app just passes copies on);
- it is newer than the running copy (never back to an older one), and PowerShell can read it.

The old copy is kept as `tally-sync.prev.ps1`. If the new copy stops with an error in its first 30 minutes, the old one is put back and that version isn't tried again. Both appear in the log and in Settings → Tally.

`run.ps1`, `install.ps1` and `update-key.xml` never change by themselves: to change them, copy the new files and run `install.ps1` again. Copies of the script from before 2026-12-10 can't update themselves: install once by hand.

For the developer: change `tally-sync.ps1`, raise `$ScriptVersion` and `TALLY_SCRIPT_VERSION` together, run `npm run tally:sign` (asks for the passphrase), commit `release.json`, deploy. The PCs install it within 20 minutes. `npm run tally:keygen` makes the key once; keep `~/.tally-sign/key.pem` and its passphrase in a password manager. If either is lost or leaked, make a new key and install `update-key.xml` on every PC by hand.

## Trying a request after hours

Only with the app's developer, after office hours, one request at a time (the rules below still apply):

- `powershell -ExecutionPolicy Bypass -File C:\TallySync\tally-sync.ps1 -Once -DryRun -SaveTo C:\TallyTrial` runs one cycle without sending anything to the app and saves every request and Tally's reply in `C:\TallyTrial`.
- `... tally-sync.ps1 -DryRun -Request C:\TallyTrial\trial.xml -SaveTo C:\TallyTrial` sends only that one export request (for example one voucher by its ID) and saves the reply.
- Saved replies hold customer names and phones: keep them on this PC or in the backups folder, never in the app's code.

## Problems

| You see | Do this |
|---|---|
| "Tally did not answer in 60 s" | Look at the Tally screen for a message box (for example "Bad formula") and close it. The script waits 15 minutes and tries again. |
| "The app refused … 401" | The key was switched off or replaced. Make a new key and run `install.ps1` again. |
| "The app refused … 422" | The voucher's GSTIN is not the business's, or the company is new. Check Settings → Tally. |
| "Update … refused: its signature does not match" | The copy wasn't signed with this PC's key. Nothing changed; the PC keeps running its copy. Tell the developer. |
| "cannot update itself: run install.ps1 again" | The task still starts `tally-sync.ps1` directly. Run `install.ps1` again so it starts `run.ps1`. |

## Stop or remove

- Stop for now: Task Scheduler → "Tally Sync" → End, or switch the connection off in Settings → Tally.
- Go back to the previous copy by hand: End the task, write the bad version (e.g. `2026-12-11`) into `%LOCALAPPDATA%\TallySync\bad-version.txt` so it isn't installed again, copy `tally-sync.prev.ps1` over `tally-sync.ps1`, start the task.
- Remove: `powershell -ExecutionPolicy Bypass -File C:\TallySync\install.ps1 -Uninstall`

## Safety rules the script follows

- Export requests only: any request containing Import or Execute is refused before it is sent.
- One request at a time, a 60 s timeout, and a 15-minute pause after any timeout.
- Before each cycle it checks that Tally answers "TallyPrime Server is Running" within 5 s.
- Filters are numbers only (MasterID, AlterID). A name is never put inside a Tally formula.
