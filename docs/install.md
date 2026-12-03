# Install - detailed walkthrough

The one-sentence install at the top of the [README](../README.md#install-in-one-sentence) covers the happy path, and [Manual install](../README.md#manual-install) lists the steps. This file is the long version: per-OS notes, troubleshooting, and what to do when something doesn't work.

---

## Supported environments

| Component | Tested | Likely-works | Won't work |
|---|---|---|---|
| **OS** | macOS 14+ (Sonoma, Sequoia) | Windows 11 + WSL for Python parts | Linux (Premiere is macOS/Windows only) |
| **Premiere Pro** | 2026 (v25), 2025 (v24) | 2024 (v23) | ≤ 2023 - CEP 12 host required |
| **Node.js** | 20.x, 22.x | 18.x | < 18 |
| **Python** | 3.11, 3.12, 3.14 | 3.10 | < 3.10 (tomllib & syntax) |
| **Claude client** | Claude Code 2.1+ | any MCP-compatible client | clients without `stdio` transport |

If you're on Linux: the analysis tools (`analyze_clips.py`, `horizon_detect.py`, `/watch`) work fine standalone - but the bridge itself talks to Premiere, and Premiere doesn't run on Linux.

---

## macOS (full setup)

```bash
# 1. System binaries
brew install node ffmpeg yt-dlp python@3.12

# 2. Clone
cd ~/Dev    # or wherever
git clone https://github.com/koptsev63/premiere-claude-bridge.git
cd premiere-claude-bridge

# 3. MCP server
cd mcp-server
npm install
cd ..

# 4. Python venv for analysis tools
cd skills/film-editing/tools
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cd ../../..

# 4b. Optional: packages for the dailies-prep / nle-handoff add-ons (0.8.4)
# skills/film-editing/tools/.venv/bin/pip install numpy av Pillow pyaaf2 pyavb

# 5. Register with Claude Code - edit ~/.claude.json
# Add the "premiere" MCP server entry (see README Quickstart step 2)

# 6. Allow unsigned CEP extensions + symlink the panel
defaults write com.adobe.CSXS.11 PlayerDebugMode 1
defaults write com.adobe.CSXS.12 PlayerDebugMode 1
ln -sf "$(pwd)/cep-extension" \
  ~/Library/Application\ Support/Adobe/CEP/extensions/com.koptsev.claude-bridge

# 6b. Tell the journal recorder where the bridge and node are (once; the
#     MCP server rewrites the same file on every start)
node mcp-server/recorder.js config

# 7. Restart Premiere → Window → Extensions → Claude Bridge
```

### macOS troubleshooting

**Panel doesn't appear under Window → Extensions:**
- Confirm `defaults read com.adobe.CSXS.12 PlayerDebugMode` returns `1`. If not, the `defaults write` didn't take - check you wrote both `CSXS.11` and `CSXS.12`.
- Restart Premiere fully (Quit, not just close window).
- If the symlink is broken: `ls -l ~/Library/Application\ Support/Adobe/CEP/extensions/com.koptsev.claude-bridge` should show `→ /your/path/cep-extension`.

**Panel says "Disconnected - retrying":**
- The MCP server isn't running. Check Claude Code's MCP status (`/mcp`) - there should be a "premiere" entry as ready.
- Port 9876 with several sessions: the session that calls a tool takes the port over (0.5.0+). If a tool says the port is held by a pid that "does not hand it over", that is a bridge from before 0.5.0 or another program: restart that Claude session or stop the pid. Meanwhile `node mcp-server/pk.js info` reaches Premiere through the panel's debug port (see "Direct path" in the README).

**Installed fine, but Claude does not see Premiere:**
- Open a **new** chat. A session loads MCP servers only at start, so the chat that ran the install has no `premiere` tools.
- In the new chat ask: "Use `pr_status` to check the bridge."
- Keep that Claude Code session (or the Code tab of the desktop app) open while you edit. The MCP server lives inside it; closing it disconnects the panel.

**`pr_status` returns `connected: false` even when panel shows green:**
- Known race condition documented in v0.1 CHANGELOG. Click "Reconnect" in the panel header.

---

## Windows (PowerShell as Admin)

```powershell
# 1. System binaries (via winget or chocolatey)
winget install --id OpenJS.NodeJS.LTS
winget install --id Gyan.FFmpeg
winget install --id yt-dlp.yt-dlp
winget install --id Python.Python.3.12

# 2. Clone
cd $env:USERPROFILE\Dev
git clone https://github.com/koptsev63/premiere-claude-bridge.git
cd premiere-claude-bridge

# 3. MCP server
cd mcp-server; npm install; cd ..

# 4. Python venv
cd skills\film-editing\tools
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
cd ..\..\..

# 5. Register with Claude Code - edit %USERPROFILE%\.claude.json

# 6. CEP debug + symlink (admin shell required)
New-ItemProperty -Path "HKCU:\Software\Adobe\CSXS.11" -Name PlayerDebugMode -Value 1 -PropertyType String -Force
New-ItemProperty -Path "HKCU:\Software\Adobe\CSXS.12" -Name PlayerDebugMode -Value 1 -PropertyType String -Force
mklink /D "$env:APPDATA\Adobe\CEP\extensions\com.koptsev.claude-bridge" "$(Get-Location)\cep-extension"

# 7. Restart Premiere
```

### Windows troubleshooting

**`mklink` fails with "You do not have sufficient privilege":**
- PowerShell must be run as Administrator. Right-click → Run as Administrator.
- Or use `cmd /c mklink ...` instead of `mklink` directly in PowerShell.

**Python venv can't find ffmpeg/yt-dlp:**
- After `winget install`, you may need to restart your terminal (or reboot) for PATH to update.
- Verify: `where ffmpeg` and `where yt-dlp` should both return something.

---

## Install as a Claude Desktop extension (.mcpb)

If you use Claude Desktop, you can install the MCP server without cloning the repo or running `npm install`.

1. Download `premiere-claude-bridge-<version>.mcpb` from the [releases page](https://github.com/koptsev63/premiere-claude-bridge/releases).
2. Open the file with Claude Desktop (double-click it, or use Settings > Extensions > Install extension) and confirm.
3. Leave the port at 9876 unless you also changed it in the panel (`cep-extension/js/main.js`).

The headless recorder (below) needs a real `node` on the machine; it does not use Claude Desktop's built-in runtime. With only the bundle and no node installed, the panel works with Claude and the Journal light stays grey.

The bundle covers only the MCP server. The Premiere panel still has to be installed: follow step 6 (allow unsigned CEP extensions and link `cep-extension/`) and step 7 of the macOS or Windows setup above, then open Window > Extensions > Claude Bridge in Premiere. The Python analysis tools and the skills are not in the bundle either. Clone the repo if you need them.

To build the bundle yourself, run `bash mcpb/build.sh`. The file is written to `mcpb/dist/`.

---

## Verifying the install

After all 6 steps:

```bash
# 1. MCP server preflight
node mcp-server/server.js --check    # should exit 0

# 2. Analysis tools preflight
PATH="$(pwd)/skills/film-editing/tools/.venv/bin:$PATH" \
  python3 skills/watch/scripts/setup.py --check
# → exit 0 if local whisper installed (no API key needed)
# → exit 3 if missing API key but you don't care (use --whisper local)

# 3. Quick smoke test from Claude Code
# In a Claude Code session:
#   /mcp   ← should show 'premiere' as connected
# Then ask Claude: "Use pr_status to check the bridge."
```

---

## The headless recorder (0.9)

The bundle in `cep-extension/` holds two extensions: the panel you see
(`com.koptsev.claude-bridge.panel`) and an invisible recorder
(`com.koptsev.claude-bridge.recorder`). The recorder keeps the local journal
while the editor works. It needs **no Claude session** and nothing to click.

**How it works**

- Premiere starts it on launch (`<AutoVisible>false</AutoVisible>`,
  `<StartOn>` `com.adobe.csxs.events.ApplicationActivate`). It has no window
  and no entry under Window > Extensions.
- `jsx/recorder.jsx` binds three Premiere events (`onProjectChanged`,
  `onActiveSequenceChanged`, `onActiveSequenceStructureChanged`) and forwards
  each to the recorder page. It reads nothing itself.
- The page starts `node mcp-server/recorder.js run` and relays: events go to
  node, node sends back the ExtendScript read to run. All decisions (when to
  read, what to write) are made in `mcp-server/lib/recorder.js`.
- A read happens 5 s after the last change event (at least once a minute
  while changes keep coming), and as a safety poll every 60 s while a saved
  project is open. The read is the same snapshot as `pr_journal_snapshot`,
  stopped by itself after 3 s so Premiere's UI never waits longer.
- An unchanged timeline writes nothing. A change becomes a snapshot plus
  decisions in `~/.premiere-bridge/journal/<project>/`, with origin and hash
  chain, exactly as a snapshot taken through Claude.
- On its first look at a project it writes `recorder_start` (recorder
  `cep-recorder`, expected every 60 s), so the report and the cue sheet show
  coverage and gaps: a time when Premiere was closed, the recorder was off,
  or reads were slow shows as a gap.

**Where it finds the bridge.** CEP pages cannot load the bridge's ES modules,
so the recorder runs them with a real node. It reads
`~/.premiere-bridge/config.json` (`bridgePath`, `node`), written by the MCP
server on every start and by `node mcp-server/recorder.js config`. Without
that file it uses the `mcp-server/` next to the symlinked `cep-extension/`
and node from `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`,
`~/.volta/bin`. If neither is found it writes one line to `recorder.log` and
tries again later (5 s, 30 s, 2 min, then every 10 min).

**What it costs**

- One node process for as long as Premiere runs (about 48 MB of memory,
  idle between reads).
- One read of the timeline per change burst and one per minute while a
  saved project is open. A read takes Premiere's UI thread for at most 3 s;
  small projects take a few tens of milliseconds. `lastReadMs` in
  `~/.premiere-bridge/recorder-status.json` shows the real number. A read
  slower than 1.5 s doubles the poll interval (up to 5 min); a project too
  big for 3 s is not recorded live (one line in the log, the poll drops to
  every 5 min, coverage shows gaps); `journal import` of the saved project
  still works for it.
- Disk: one snapshot file per change (a few KB for a small project, grows
  with the number of clips), one line per decision.
- Nothing leaves the machine. Sharing is separate and off unless the editor
  opts in.

**Files** (all in `~/.premiere-bridge/`): `recorder-status.json` (what the
panel shows), `recorder.log` (errors and start/stop lines only, rotated at
512 KB), `recorder-off` (the off switch), `config.json`.

**Turning it off**

- In the panel: untick **Record** in the Journal block. The light goes grey.
- Or by hand: `touch ~/.premiere-bridge/recorder-off` (or
  `node mcp-server/recorder.js off`). Delete the file (or `recorder.js on`)
  to turn it back on. The recorder checks it before every read; while it
  exists it reads nothing.
- To remove the recorder entirely, delete the second `<Extension>` from
  `cep-extension/CSXS/manifest.xml` and restart Premiere.

**The panel's Journal block** (first thing in the panel): the light (green
when the recorder is alive and looked at the timeline in the last 3 minutes,
grey otherwise) with "last recorded HH:MM"; today's decisions by origin; the
hash-chain check; **Export AI cue sheet**, which writes the cue sheet of the
open project to `~/.premiere-bridge/exports/` and opens that folder.

**Checked by tests vs. live.** `npm test` covers the recorder logic with
the ExtendScript call mocked (debounce, poll, back-off, off switch, no
project, over-limit, unchanged timeline, status, log, stdio protocol), the
CEP helpers (light, off switch, finding the bridge) and the manifest. Not
covered without Premiere: that Premiere starts the invisible extension,
that the three events fire and reach the page, the real read time, and the
panel's Journal block in CEP.

**Live test (Premiere 2026)**

1. `node mcp-server/recorder.js config`, then quit and restart Premiere.
   Do not open a Claude session.
2. `tail -f ~/.premiere-bridge/recorder.log`: expect
   `recorder start pid ... session ...` within seconds of Premiere starting.
   A line `event bind: ...` means events are not bound (the poll still runs).
3. Open a saved project. Within ~1 min the panel's Journal light is green,
   "last recorded HH:MM" shows the current time;
   `~/.premiere-bridge/recorder-status.json` has your project and a small
   `lastReadMs`.
4. Trim a clip on the timeline. About 5 s later a new file appears in
   `~/.premiere-bridge/journal/<project>/snapshots/` and the panel shows
   "Today: N decisions" one higher (within 20 s).
   `node mcp-server/pk.js journal report --project <name>.prproj --md` lists the trim.
5. Leave the project untouched for 3 min: no new snapshot files; the light
   stays green.
6. Untick **Record**: the light goes grey; trims make no new snapshots.
   Tick it again: the next read records them.
7. Click **Export AI cue sheet**: Finder opens `~/.premiere-bridge/exports/`
   with `cuesheet-<project>-<date>.csv/.html`; its coverage section starts
   at the `recorder_start` of step 3.
8. Quit Premiere: the log ends with `recorder stop (stdin closed)` and no
   `recorder.js run` process is left (`pgrep -fl recorder.js`).

---

## Packaging: what a one-click installer would need

Not built. Facts for whoever builds one:

- **Loading the extensions.** Unsigned CEP extensions load only with
  `PlayerDebugMode` set to 1 for the CSXS version in use (`com.adobe.CSXS.12`
  for Premiere 2025-2026, CEP 12). Without it the extension has to be a
  signed ZXP: signed with Adobe's `ZXPSignCmd` and a certificate (a
  self-signed one is accepted), with a timestamp so it stays valid after the
  certificate expires.
- **Installing a ZXP.** Adobe's Extension Manager is gone; the current
  command-line installer is Adobe's Unified Plugin Installer Agent
  (`UnifiedPluginInstallerAgent --install <file.zxp>`, installed with
  Creative Cloud), or a third-party ZXP installer. Copying the unpacked
  folder into `~/Library/Application Support/Adobe/CEP/extensions/`
  (per user) or `/Library/Application Support/Adobe/CEP/extensions/` (all
  users) also works.
- **A macOS .pkg.** Gatekeeper blocks an unsigned, un-notarised .pkg
  downloaded from the internet. It needs an Apple Developer Program
  membership, a "Developer ID Installer" certificate to sign it
  (`productsign`), notarisation (`xcrun notarytool submit --wait`) and a
  stapled ticket (`xcrun stapler staple`). Any binary shipped inside (for
  example node) must be signed with "Developer ID Application" and the
  hardened runtime to pass notarisation.
- **node.** The recorder and the MCP server need node 18+. An installer
  either requires it (Homebrew, nodejs.org) or ships one, and writes
  `~/.premiere-bridge/config.json` with its path.
- **Windows.** The extension folder is
  `%APPDATA%\Adobe\CEP\extensions\` (per user); `PlayerDebugMode` is a
  registry string under `HKCU\Software\Adobe\CSXS.12`. An unsigned installer
  runs but triggers SmartScreen; Authenticode signing avoids the warning.
- **Lifetime.** Premiere 2026 still runs CEP 12 extensions and ExtendScript;
  Adobe has said CEP will be disabled by default from December 2028 (UXP is
  the successor), so a ZXP installer has a limited life.

---

## Optional: Whisper backends

`/watch` needs one of these to transcribe audio:

### `local` (recommended, no key, free, offline)
```bash
pip install -U openai-whisper
# Default model: medium (~1.5GB, downloaded on first run)
# Override: WATCH_LOCAL_WHISPER_MODEL=small  (244MB, faster, decent quality)
#           WATCH_LOCAL_WHISPER_MODEL=large-v3  (3GB, best, slower)
```

### `groq` (cloud, fastest, ~$0.0002/min)
```bash
# Get a key from https://console.groq.com/keys
mkdir -p ~/.config/watch
echo "GROQ_API_KEY=gsk_..." > ~/.config/watch/.env
chmod 600 ~/.config/watch/.env
```

### `openai` (cloud, slowest, ~$0.006/min, English-only quality)
```bash
echo "OPENAI_API_KEY=sk-..." >> ~/.config/watch/.env
```

`/watch` picks Groq → OpenAI → local in that order by default. Force one with `--whisper {groq,openai,local}`.

---

## Uninstall

```bash
# Remove CEP panel symlink
rm ~/Library/Application\ Support/Adobe/CEP/extensions/com.koptsev.claude-bridge   # macOS
# or rmdir on Windows

# Disable CEP debug mode
defaults delete com.adobe.CSXS.11 PlayerDebugMode    # macOS
defaults delete com.adobe.CSXS.12 PlayerDebugMode

# Remove MCP server entry from ~/.claude.json
# (delete the "premiere" key from "mcpServers")

# Delete the cloned repo
rm -rf ~/Dev/premiere-claude-bridge
```

---

## Still stuck?

Open an issue with:
- Your OS + Premiere version
- The output of `node mcp-server/server.js --check` (or whatever errored)
- Whether the panel shows green or red

I read every issue. - Vladimir
