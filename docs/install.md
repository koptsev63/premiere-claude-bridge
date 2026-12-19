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

**How it works (file mode, the default)**

- Premiere starts it on launch (`<AutoVisible>false</AutoVisible>`,
  `<StartOn>` `com.adobe.csxs.events.ApplicationActivate`). It has no window
  and no entry under Window > Extensions.
- The page starts `node mcp-server/recorder.js run`. All decisions are made
  there (`mcp-server/lib/recorder.js`).
- **Premiere is never asked to read the timeline.** ExtendScript runs on
  Premiere's main thread, so any read of a big timeline freezes the editor;
  the recorder does not do it. It watches the saved project file (every
  Cmd+S) and Premiere's Auto-Save folders for that project (next to the
  project, in Documents, the folder set in the preferences), checking file
  times every 5 s. A save that has not changed for 3 s is parsed in node by
  the same parser as `pk.js journal import` and recorded.
- The one ExtendScript call: `app.project.path`, a property read, when the
  recorder starts and when `onActiveSequenceChanged` fires (a project
  opened, a tab switched), at most once per 30 s, waiting 3 s at most; with
  no answer it stops asking for 10 min. Without an answer the project is
  found from its saves: a new auto-save, or a recent project saved since
  the recorder started. `jsx/recorder.jsx` binds only that one event.
- A save equal to the last snapshot writes nothing (and marks the timeline
  as seen unchanged at that moment). A save older than what the journal
  already has (the server's autopilot read it first) is not diffed
  backwards. Changes become a snapshot plus decisions in
  `~/.premiere-bridge/journal/<project>/`, with origin and hash chain.
- A **look** is checking the files: every 60 s the recorder marks coverage
  (`recorder_start` once per session with `mode: "file"`, `coverage_gap`
  after more than 2 min without a look) and lists running bridge processes
  (`ps`, for origin, below). Granularity: everything done between two
  saves shows up as one change at the later save; the cue sheet header says
  "recorded at each project save / Premiere auto-save".
- Origin: the recorder keeps `journal/.bridge-presence.json`, the times it
  watched and the bridge processes (`server.js`, `pk.js`, any version or
  clone) it saw. When it watched the whole window between two snapshots,
  no bridge process was alive in it and no call is logged, the decisions
  are `not_via_bridge` with `origin_reason` `bridge_server_not_running`.
  Anything less certain stays `unresolved` with its reason.

**Live mode (opt-in, not recommended for big projects).**
`node mcp-server/recorder.js mode live`, then restart Premiere: the 0.9
preview behaviour, a time-bounded read of the open timeline 5 s after
change events and every 60 s, each holding Premiere's UI for up to 3 s.
`node mcp-server/recorder.js mode file` goes back.

**Where it finds the bridge.** CEP pages cannot load the bridge's ES modules,
so the recorder runs them with a real node. It reads
`~/.premiere-bridge/config.json` (`bridgePath`, `node`, `recorder.mode`), written by the MCP
server on every start (the mode is kept) and by `node mcp-server/recorder.js config`. Without
that file it uses the `mcp-server/` next to the symlinked `cep-extension/`
and node from `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`,
`~/.volta/bin`. If neither is found it writes one line to `recorder.log` and
tries again later (5 s, 30 s, 2 min, then every 10 min).

**What it costs**

- In Premiere: one property read per project open / sequence switch. Nothing
  else.
- In node (its own process, about 50 MB): a stat of a few files every 5 s,
  `ps` once a minute, and one parse per save. `lastParseMs` / `maxParseMs`
  in `~/.premiere-bridge/recorder-status.json` show the real numbers
  (measured: a synthetic 2,000-clip project, 47 MB of XML, about 50-60 ms on
  an idle M-series Mac, up to ~0.8 s under load; a real 254-clip project
  7-25 ms).
- Disk: one snapshot file per changed save, one line per decision.
- Nothing leaves the machine. Sharing is separate and off unless the editor
  opts in.

**Files** (all in `~/.premiere-bridge/`): `recorder-status.json` (what the
panel shows), `recorder.log` (errors and start/stop lines only, rotated at
512 KB), `recorder-off` (the off switch), `config.json`.

**Turning it off**

- In the panel: untick **Record** in the Journal block. The light goes grey.
- Or by hand: `touch ~/.premiere-bridge/recorder-off` (or
  `node mcp-server/recorder.js off`). Delete the file (or `recorder.js on`)
  to turn it back on. The recorder checks it before every scan; while it
  exists it reads no file and asks Premiere nothing.
- To remove the recorder entirely, delete the second `<Extension>` from
  `cep-extension/CSXS/manifest.xml` and restart Premiere.

**The panel's Journal block** (first thing in the panel): the light (green
when the recorder is alive and looked at the timeline in the last 3 minutes,
grey otherwise) with "last recorded HH:MM"; today's decisions by origin; the
hash-chain check; **Export AI cue sheet**, which writes the cue sheet of the
open project to `~/.premiere-bridge/exports/` and opens that folder.

**Checked by tests vs. live.** `npm test` covers file mode (saves and
auto-saves into the journal, only the path question sent, throttling and
back-off, discovery from auto-saves, off switch, older auto-saves, a
2,000-clip parse benchmark), presence and the `bridge_server_not_running`
origin, the granularity line, live mode with the ExtendScript call mocked,
the CEP helpers and the manifest. Not covered without Premiere: that
Premiere starts the invisible extension, that `onActiveSequenceChanged`
reaches the page, and the real auto-save timing.

**Live test (Premiere 2026, file mode)**

1. `node mcp-server/recorder.js mode` says `file`. `rm ~/.premiere-bridge/recorder-off`
   (or `node mcp-server/recorder.js on`), then quit and restart Premiere
   (the CEP page and its node process load new code only on a restart).
   Do not open a Claude session.
2. `tail -f ~/.premiere-bridge/recorder.log`: expect
   `recorder start (file mode) pid ... session ...` within seconds.
3. Open a saved project. `recorder-status.json`: `mode` `file`, your
   project, `projectFrom` `extendscript`, `pathAsks` 1-2,
   `lastPathAskMs` small, `extendScriptTimelineReads` 0.
4. Work for 10 minutes on the big project as usual: scrub, trim, play.
   **Expected: nothing to notice** - no beachball, no stutter, no lag after
   an edit. (Compare with `mode live` if in doubt.)
5. Trim a clip and press Cmd+S. Within ~10 s a new file appears in
   `~/.premiere-bridge/journal/<project>/snapshots/`, `lastIngest.kind` is
   `project`, `lastParseMs` is filled, the panel's "Today" count rises.
6. Wait for an auto-save (Premiere's interval, default 15 min, or set it
   to 1 min for the test): `lastIngest.kind` is `autosave`.
7. With no Claude session and no `pk.js` running since the recorder
   started, the decisions of step 5 show `not_via_bridge` /
   `bridge_server_not_running` in
   `node mcp-server/pk.js journal report --project <name>.prproj --md`.
   With a bridge server running they stay as the action log says.
8. **Export AI cue sheet**: the header has "Recording granularity: Recorded
   at each project save / Premiere auto-save".
9. Untick **Record**: no new snapshots on save. Tick it again.
10. Quit Premiere: the log ends with `recorder stop (stdin closed)` and no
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
