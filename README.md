# An open record of AI use in film editing

**premiere-claude-bridge** keeps an open, vendor-neutral record of what AI did in the edit of a film. It is for the people who ask about it: producers, funds, festivals and insurers. It works on Adobe Premiere Pro and DaVinci Resolve, and it is MIT-licensed.

It does not need to be installed on the day the edit starts. Point it at the saved states of a finished film (Premiere auto-saves and project files, Resolve projects, backups and `.drp` exports) and one command rebuilds the edit decisions from save to save and the origin of each one, as far as the logs on that computer allow.

The record says what it saw and what it did not see: saves it could read, gaps between them, AI tools that keep no log on the computer. There is no "human" label. Statements about human involvement are left to the producer to sign. It is a record, not a certificate.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![MCP](https://img.shields.io/badge/Model%20Context%20Protocol-compatible-blue.svg)](https://modelcontextprotocol.io/)
[![Status: Beta](https://img.shields.io/badge/status-beta-yellow.svg)](#status)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#contributing)

## Make the record for a finished film

You need Node.js 20 or newer and a clone of this repo (`cd mcp-server && npm install`; `node install.mjs` does it too). Neither Premiere nor Resolve has to be running.

```bash
# Premiere: the project's Auto-Save folder, or one or more .prproj files
node mcp-server/pk.js journal declare "<Auto-Save folder>"

# Resolve: a Project.db or project folder from the project library, backups or .drp exports;
# --as merges several files into one project history (e.g. versions v11, v12, v17)
node mcp-server/pk.js journal declare v11.drp v12.drp v17.drp --as "Episode 3"

# Also look for Claude Code and Codex session logs on this computer (tool names and times only)
node mcp-server/pk.js journal declare "<Auto-Save folder>" --agent-logs

# Later: check that nothing in the record changed
node mcp-server/pk.js journal declare --check declaration.json
```

From Claude or Codex the same thing is the MCP tool `pr_journal_declare`. You get a folder (default `~/.premiere-bridge/exports/declaration-<project>-<date>/`) with:

- `declaration.md`: the sheet for the producer. The columns of the Goya 2027 rules (art. 3.4.3: phase, nature, purpose, tool), a block for the declaration in the Spanish cultural certificate application (Orden CLT/641/2025) left for the producer to sign, what the record saw and did not see, and an integrity section.
- `declaration.json`: everything in the sheet, every decision, every source file with its SHA-256, and a record digest.
- `decisions.csv`: one row per decision.
- `otio/<sequence>.otio`: each sequence as OpenTimelineIO, with the provenance in clip metadata.
- `journal/`: the hash-chained journal built for this record. The editor's own journal is never touched.

On the director's own teaser project (Premiere 26) it read 20 auto-saves from 9 Sep to 6 Oct 2026, 29 sequences, and rebuilt 847 decisions in about 7 seconds. Details: [docs/declaration.md](docs/declaration.md). One page for partners and grant reviewers: [docs/ONE-PAGER.md](docs/ONE-PAGER.md).

The rest of this page is the tool the record grew out of: an AI assistant editor that works inside Premiere and Resolve.

## The assistant editor: Claude or Codex inside Premiere and Resolve

**premiere-claude-bridge** is also a free, open-source MCP server that lets Claude Code or Codex do the assistant editor's work inside your own project. You ask in plain language. It logs the footage, transcribes the speech, lays out a rough cut on your timeline and checks the result before you ship it.

![Claude builds, measures, fixes and grades a 40-second cut in Premiere Pro](docs/demo/full-pipeline.gif)

*Recorded live in Premiere Pro and replayed at speed: 41 tool calls in three minutes. Claude imports 16 shots and a music track, lays the shots on the beat as colour-coded blocks, mixes the sound, exports and measures the result. Two gates fail: loudness is at -18 LUFS and two cuts miss the hit by under three frames. It fixes both in the timeline and measures again until every gate passes. Then it grades with Lumetri, keyframes a push-in and builds a 9:16 reel with captions and a 15-second teaser. The Premiere window is the raw recording; the log panel on the left and the step captions were added in the edit. [Watch the mp4 with sound](docs/demo/full-pipeline.mp4).*

## Install

You need Premiere Pro 2025 (v25) or newer, or DaVinci Resolve Studio, and a Claude or Codex subscription. The steps below are for Premiere on a Mac or a Windows PC. Tested on macOS. On Windows nobody has confirmed them with a real Premiere yet: if you try, please [tell us how it went](https://github.com/koptsev63/premiere-claude-bridge/issues).

1. Install **Node.js** from [nodejs.org](https://nodejs.org): the big button with the LTS version (20 or newer).
2. Download [the project as a ZIP](https://github.com/koptsev63/premiere-claude-bridge/archive/refs/heads/main.zip) and unpack it into your home folder, where it can stay. The bridge runs from this folder. Not into Downloads, Desktop or Documents. (If you use git, clone it instead: a clone updates itself.)
3. Open a **new** Terminal window (on Windows: PowerShell). Type `node` and a space, drag the file `install.mjs` from the folder into the window, press Enter.
4. Quit Premiere and Claude completely and open them again.
5. In Premiere open **Window > Extensions > Claude Bridge** and wait for the green "Connected to Claude". Start a **new** chat and ask: "Check the connection to Premiere."

The installer says every step before it does it. It downloads the server's libraries, links the panel into Premiere's extensions folder, allows Premiere to load unsigned panels, adds the bridge to Claude Code and tests the server. A panel folder that is already there is moved to a backup. `node install.mjs --dry-run` only says what it would do, `node install.mjs --uninstall` takes it out again.

Keep the Claude session open while you edit: the bridge lives inside it.

**Or let Claude do it.** Open Claude Code (the Code tab of the Claude desktop app works) and send it this:

```
Install premiere-claude-bridge from github.com/koptsev63/premiere-claude-bridge following its README, and take me to the green "Connected" label in Premiere.
```

**Or no terminal at all, in the Claude Desktop app.** Double-click the `.mcpb` file from the [releases page](https://github.com/koptsev63/premiere-claude-bridge/releases/latest), then ask Claude: "Install the Premiere panel." It says what it will change, does it after your yes, and tells you to restart Premiere. The panel is inside the file in releases after 1.0.0.

**DaVinci Resolve Studio** has no panel. Set **Preferences > System > General > External scripting using** to **Local**, restart Resolve, and ask Claude to set the project up for Resolve.

Something does not work, or you prefer to do it by hand: [Manual install](#manual-install) and [docs/install.md](docs/install.md).

## For editors (Russian-speaking users)

**How to install.** Open Claude (the app, Code tab) and send it this phrase:
"Install the Premiere bridge from github.com/koptsev63/premiere-claude-bridge and take me to the green Connected label in Premiere." Claude does the rest and tells you when to restart Premiere.

**How to work.** In Premiere open Window → Extensions → Claude Bridge. The panel should be green. Talk to Claude in plain words: "build a 1080 by 1920 sequence from this file", "put markers on the pauses", "open all the podcast sequences in tabs".

**How to update.** Tell Claude: "update the bridge". Then close and reopen Claude, and in Premiere close and reopen the panel. When a new version is out, Claude says so when it checks the connection.

**If Premiere does not respond.** Most often Premiere has a dialog open that is waiting for a click. Ask Claude: "Is Premiere waiting for a click?" It will name the window and the button.

**If a video arrives with no picture.** Clips from YouTube are often in a format that Premiere opens without an image. Just ask Claude to import the file: the bridge checks it beforehand and makes a working copy if needed.

**Help train the assistant.** The panel has a checkbox "Help train the assistant". It is off unless you say yes: Claude asks you once, the panel shows the same question until you answer, and until then nothing leaves your computer. The editing journal is kept locally either way. If you tick it (or tell Claude "send the journal"), the bridge sends an anonymized outline of the edit: where the cuts are, how many frames were trimmed, shot lengths, and which edits were made by AI through the bridge. No video, no audio, no names. Only work done after you turned it on is sent. To stop, uncheck the box or tell Claude "do not send the journal". A project under NDA can be excluded: the checkbox "Do not send this project" or the phrase "do not send this project" to Claude. If you turn off the main checkbox, everything already sent is deleted. Details and the privacy policy: [DATA.md](DATA.md).

**Editors' chat.** Questions, bugs, wishes, techniques: [t.me/+Fw5nSiqUkCswNjBi](https://t.me/+Fw5nSiqUkCswNjBi)

## What you can ask it to do

**Sort the footage**
- Watch a whole folder of rushes and write a log: what is in the shot, where the motion and the sound are, which clips are shaky or tilted. You get one page with a frame strip per clip.
- Transcribe speech offline, in Russian, English, Hungarian and other languages, then flag the words it probably misheard.
- Find material by words: a character's lines, a topic, "the long monologue at night".

**Build the cut**
- Put takes on the timeline in order and mark the story beats.
- Cut out pauses and dead air.
- Pick the strongest moments of a long recording for a short version.
- Build two contrasting rough cuts from the same material so you choose.
- Make variants of a cut you built by hand: drop a scene, insert a block, keep every other frame where it was.

**Sound and subtitles**
- Duck music under speech and level the takes against each other.
- Deliver subtitles as SRT and burned in.

**Colour and hand-off to the colourist**
- Match camera, AI-generated and drone shots to one colour point, shot by shot, then bake three looks as LUTs and render them with ffmpeg.
- Pull a "kolbasa" for grading from an editor's Resolve `.drt`: every shot relinked to the camera originals, grade removed, ProRes 422 HQ. It stops before the render if one shot out of eighty does not match the editor's cut.

**Check before delivery**
- Refuse a grade with blown highlights or red skin, and a grade nobody can see.
- Refuse a file with wrong proportions, shaky edges or no sound.

**Follow your hands.** Move the cuts, retype a caption, save the project. It reads your saved `.prproj` and works from your version from then on.

It has no taste. Decisions stay with you; it takes the logging, sorting and checking.

## What an editor said

> "Everything installed by your instruction with no problems. The only snag was setting up the first connection."
>
> "So far I have used the assistant only for basic organisation of files on the timeline, like putting takes in chronological order and cutting the empty phases. It handled that very well, it is all quite intuitive."
>
> Andrey, film editor, October 2026

The snag he hit is now step 2 above.

## New in 0.4: the wrong shot nobody sees

A real Sunday on a festival teaser. The editor cut it in Resolve on proxies and sent a `.drt`. The colourist needed the same cut on the 4K S-Log3 camera originals. The import looked clean and the length matched to the frame. One shot of 79 was still wrong, and it went out three times:

1. Resolve put a crowd shot where the editor had an orbit around the hero.
2. The "fix" trusted the number in the `.drt` and put in a third shot.
3. The editor sent the timecode, and only then was the shot right.

A contact sheet with a frame every seven seconds cannot see a three-second shot. So `core/drt_audit.py` reads the cut twice, once from the `.drt` and once from what the NLE actually laid down, and compares them clip by clip. If they disagree, it does not render. It prints both readings and asks you for the editor's timecode. Neither file is the truth. The editor is. A clip the editor played backwards or retimed is read through Resolve's speed map, not its In field: a reverse goes into the pull as the forward source piece with a note to flip it back, any other speed change stops for the editor's timecode.

Same release: `core/shotmatch.py` pulls camera, AI and drone shots to one colour point and bakes the result into LUTs, about 60 times faster than grading every frame in Python. Details in [CHANGELOG](CHANGELOG.md).

## Demo

The clip at the top of this page is one session from an empty project to a measured export. A shorter one, with no cuts: a vertical reel assembled from one request in 23 seconds.

![Real session: one prompt, Claude assembles a vertical reel in Premiere Pro](docs/demo/reel-session.gif)

*One request in Claude, and the bridge imports the clips, builds the vertical sequence, lays the shots on the timeline and adds markers and captions. [Watch the mp4](docs/demo/reel-session.mp4).*

The same kind of session as text:

```
You:    "Open Premiere. Import all .MTS from ~/Desktop/Footage/.
        Create a 1080p25 sequence called 'Rough'. Place clips
        00118 (1-6s), 00149 (4-9s), 00130 (1-5s) on V1 in order.
        Add markers at every emotional beat per Murch's hierarchy."

Claude: ✓ Imported 108 clips into bin '01_Source_MTS'
        ✓ Created Rough - 1920x1080, 25fps, 3 V / 6 A tracks
        ✓ Placed 3 clips on V1, total 14 sec
        ✓ Marked 5 emotional beats: HOOK @0s, COMEDY @5s,
          PIT @8s, BREATH @11s, PAYOFF @13s
```

→ Real output from this exact prompt. See [`examples/grave-stakes-teaser/cutlist_v3.json`](examples/grave-stakes-teaser/cutlist_v3.json) for the full 12-clip cutlist that built the case-study teaser.


## How this compares to other Premiere and Resolve MCP servers

There are about fifteen Premiere MCP servers on GitHub now, and several for Resolve. The big ones are good at something this project is not, so here is the honest split (checked October 2026).

**Where the others are ahead**

- **Typed timeline tools.** [hetpatel-11/Adobe_Premiere_Pro_MCP](https://github.com/hetpatel-11/Adobe_Premiere_Pro_MCP) and [leancoderkavy/premiere-pro-mcp](https://github.com/leancoderkavy/premiere-pro-mcp) ship hundreds of typed tools for effects, keyframes, transitions and multicam. Here those go through `pr_eval_jsx`.
- **Install.** They have npm packages. This is a folder with an install script, or a `.mcpb` file for Claude Desktop.
- **UXP.** Both have a UXP preview. This panel is CEP only.
- **Resolve depth.** [samuelgursky/davinci-resolve-mcp](https://github.com/samuelgursky/davinci-resolve-mcp) covers Fusion, Fairlight and the free edition. This project needs Resolve Studio and is tested on macOS.

**What this project does that their READMEs do not mention**

| | |
|---|---|
| **Your edits come back** | Reads the saved `.prproj` and conforms every later render to what you changed by hand |
| **Gates that refuse** | Colour, loudness and delivery checks raise an error instead of shipping a bad file |
| **Work before the timeline** | Auto-log of raw footage, offline transcript, dead-air removal, two rough-cut variants, subtitles |
| **An editing method** | Walter Murch's Rule of Six as decision rules in `skills/film-editing/SKILL.md` |
| **One brain, two editors** | The same cut list goes to Premiere or Resolve |
| **Small surface** | 39 tools, one of them the escape hatch `pr_eval_jsx`: a few dozen, not hundreds, so the model does not need a tool search to find its way |

If you need an agent that can reach every button in Premiere, pick one of the big servers. If you want an assistant editor for documentary material that checks its own output and follows your manual changes, this one is for you.

## Why I built this

I'm a film director (festival shorts, currently developing two features in screenplay labs - *Doukhobors* in TFL Next, *Grave Stakes* in Cinéfondation). I monkey with Adobe Premiere all the time, and I burn 4-6 hours per teaser on the same boring assistant-editor work: watching all the dailies, writing notes in Excel, dragging selects to a timeline, trimming, re-timing.

I tried Adobe's own AI tools. Their official Creative Cloud connector advertises "Premiere capabilities" but the actual surface is four cloud video tools that have nothing to do with the desktop app. The Adobe docs themselves say: *for trim by timestamp, use Adobe Premiere*. So I made the thing that actually does that.

The non-obvious bit: I didn't want a chatbot that randomly clicks buttons. I wanted one that **thinks like an editor**. So the core of this repo is `skills/film-editing/SKILL.md` - Walter Murch's *In the Blink of an Eye* compressed into machine-actionable decision rules. Every cut my AI assistant proposes ranks Emotion > Story > Rhythm > Eye-trace > 2D > 3D, and I can override per shot.

It worked on my actual *Grave Stakes* teaser. I wanted other directors and editors to have the same thing without re-implementing the bridge from scratch.


## Honest limitations

The bridge gives Claude full programmatic control of Premiere. With the `watch` skill bundled, the previous "stop-frames only" limitation is **largely closed**. What remains:

- **Sub-frame timing intuition.** Murch-level "trim 8 frames" calls still need a human editor.
- **Micro-expression nuance.** Frames + transcript get you 80% of the way; the last 20% is taste.
- **Dramaturgy from nothing.** Structure must be specified - the skill won't invent the through-line.

Position it as: **senior assistant editor + automation, not director's editor.**


---

# For developers

## Manual install

### Prerequisites

You pick one **agent** and one **NLE** - the bridge connects them:

- **Agent:** [Claude Code](https://claude.ai/download) **or** OpenAI **Codex** (both speak MCP) - or any MCP-compatible client
- **NLE:** **Adobe Premiere Pro 2025 (v25) or newer** **or** **DaVinci Resolve _Studio_** (the paid Studio - the free edition has no scripting API or stabilizer). Premiere runs on macOS/Windows; the Resolve path is tested on macOS.
- **Node.js 20+** for the MCP server, from [nodejs.org](https://nodejs.org)
- Optional: **Python 3.11+** and **ffmpeg** for the analysis tools (step 4). The bridge works without them.

You drive it by **talking in plain language** - no commands to memorize. The terminal is only for the one-time install.

### The short way

```bash
git clone https://github.com/koptsev63/premiere-claude-bridge.git
cd premiere-claude-bridge
node install.mjs
```

Then restart Premiere and Claude, and open **Window > Extensions > Claude Bridge**. The steps below do the same by hand.

### 1. Download and install the libraries

```bash
git clone https://github.com/koptsev63/premiere-claude-bridge.git
cd premiere-claude-bridge/mcp-server
npm install --no-save
cd ..
```

On Windows PowerShell write `npm.cmd` instead of `npm`. If `node` or `npm` is "not recognized" right after installing Node.js, open a new terminal window.

### 2. Add the bridge to Claude Code

Run this in the `premiere-claude-bridge` folder.

macOS:
```bash
claude mcp add --scope user premiere -- node "$(pwd)/mcp-server/server.js"
```

Windows (PowerShell):
```powershell
claude mcp add --scope user premiere '--' node "$PWD\mcp-server\server.js"
```

Another MCP client: add a server named `premiere` with the command `node` and the full path of `mcp-server/server.js` as its argument.

### 3. Put the panel into Premiere

Run this in the `premiere-claude-bridge` folder.

macOS:
```bash
defaults write com.adobe.CSXS.12 PlayerDebugMode 1
mkdir -p ~/Library/Application\ Support/Adobe/CEP/extensions
ln -sfn "$(pwd)/cep-extension" ~/Library/Application\ Support/Adobe/CEP/extensions/com.koptsev.claude-bridge
```

Windows (PowerShell, an ordinary window, no administrator rights):
```powershell
reg add HKCU\Software\Adobe\CSXS.12 /v PlayerDebugMode /t REG_SZ /d 1 /f
New-Item -ItemType Directory -Force "$env:APPDATA\Adobe\CEP\extensions"
New-Item -ItemType Junction -Path "$env:APPDATA\Adobe\CEP\extensions\com.koptsev.claude-bridge" -Target "$PWD\cep-extension"
```

Then, once: `node mcp-server/recorder.js config` (tells the journal recorder where the bridge and node are; a Claude session with the bridge writes the same file on start).

`node mcp-server/server.js --check` says what is ready and what is missing.

Restart Premiere → **Window → Extensions → Claude Bridge** → green "Connected to Claude". The Journal light at the top turns green within a minute of opening a saved project.

### First connection (where people get stuck)

1. **Keep a Claude Code session open.** The MCP server is a child process of your Claude session. Close the session (or the Code tab in the desktop app) and the panel drops to "Disconnected".
2. **Start a new chat after installing.** A session only loads MCP servers when it starts, so the chat you installed from does not see the bridge yet.
3. **Ask for a health check first:** "Use `pr_status` to check the bridge." A reply with your Premiere version and project name means everything is wired up.

### 4. (Optional) Enable the analysis tools

Python 3.11+, ffmpeg and yt-dlp. With [Homebrew](https://brew.sh) on a Mac:

```bash
pip install -U pillow opencv-python-headless openai-whisper
brew install yt-dlp ffmpeg          # macOS
# Linux: sudo apt install ffmpeg && pip install yt-dlp
```

`openai-whisper` is the offline transcription backend for `/watch` - no API key needed, works on Hungarian/Russian/etc. far better than the cloud `whisper-1`.

→ **Detailed install + troubleshooting:** [`docs/install.md`](docs/install.md)


## Tools (MCP commands Claude can call)

| Tool | What it does |
|---|---|
| `pr_status` | Bridge health check + Premiere version + active project info |
| `pr_get_project_info` | List all bins + project items (with nodeId for reference) |
| `pr_get_active_sequence` | Sequence dimensions, fps, track count |
| `pr_list_timeline` | Full track-by-track clip dump (in/out, start/end, duration) |
| `pr_get_selected` | Currently selected clips on timeline |
| `pr_get_playhead` / `pr_set_playhead` | CTI control |
| `pr_add_marker` | Place marker at given time with name + comment |
| `pr_export_ame` | Queue export to Adobe Media Encoder with .epr preset (Match Source; proxy presets refused) |
| `pr_import_captions` | Import .srt files one at a time, a caption track for each |
| `pr_list_video_effects` | Effect names as this Premiere knows them (localized UI) |
| `pr_add_video_effect` | Add an effect by English or local name, verified by component count |
| `pr_eval_jsx` | Escape hatch - run any ExtendScript code, last expression returned |
| `pr_ping` / `pr_dialog_check` | Cheap health; "is Premiere waiting for a click?" (modal window detector, 0.6) |
| `pr_probe_media` / `pr_import_media` | Codec and disk gate (AV1/VP9 come in as sound only), H.264 copy of a range, import one file per call |
| `pr_make_sequence` | Sequence from a clip range without any dialog: size, fps, bin; settings read back |
| `pr_set_motion` / `pr_set_motion_keyframes` | Scale / Position / Rotation on a clip, in pixels; hold keyframes for shot changes |
| `pr_add_markers` / `pr_list_markers` | Markers in bulk, count verified |
| `pr_open_sequences` / `pr_activate_sequence` | Tabs and the active sequence |
| `pr_get_timeline` / `pr_get_inout` | Any sequence's clips with borders in seconds; the render range after a manual trim |
| `pr_delete_sequence` / `pr_move_to_bin` / `pr_list_bin` / `pr_save_project` | Project housekeeping |
| `pr_build_sequences` | Many sequences from one spec: import, create, motion, keyframes, markers, open |
| `pr_install_panel` | Put the panel into Premiere, or update it. Says what it will change first, does it after a yes |
| `pr_share` / `pr_update_bridge` | Help train the assistant (off unless the editor opts in, since 0.9; see [DATA.md](DATA.md)); update in one sentence: "update the bridge" |
| `pr_journal_snapshot` / `pr_journal_report` / `pr_journal_verify` / `pr_journal_cuesheet` / `pr_journal_declare` | The editor's journal (0.7): snapshots of every sequence, diffs as editing decisions, the hand report; the hash-chain check and the AI cue sheet export (0.9); the AI use record for a finished film, from its saved states, and its integrity check (1.0) |

→ **Full tool reference + ExtendScript recipes:** [`docs/tools.md`](docs/tools.md)

### New in 1.0: the AI use record for a finished film

- `pk.js journal declare` / `pr_journal_declare` builds the record from saved states: a Premiere Auto-Save folder or `.prproj` files, a Resolve `Project.db` or project folder, project backups or `.drp` exports, or the name of a project the bridge already journals. `--as` merges several files into one project history. See [docs/declaration.md](docs/declaration.md).
- Four origins: `via_bridge_ai`, `other_agent_window` (with `--agent-logs`, a time match with a Claude Code or Codex session log on this computer), `not_via_bridge`, `unresolved`. No "human" label.
- Output: `declaration.md` (Goya 2027 art. 3.4.3 columns, a block for the Orden CLT/641/2025 declaration left to the producer, what was and was not seen), `declaration.json`, `decisions.csv`, one `.otio` per sequence with provenance under `premiere_claude_bridge`, and a hash-chained journal of the record's own.
- `pk.js journal declare --check declaration.json` re-checks the record digest, the journal chain, the CSV and OTIO hashes and the source files still on disk. An integrity check, not a signature.
- Checked on 20 auto-saves of the director's teaser project (847 decisions, about 7 s), on a whole Auto-Save folder of 107 auto-saves of 18 projects (about 50 s with 18 GB of agent logs), and on five saved versions of a Resolve 21 episode project. 119 OTIO files with 13,238 clips read back by opentimelineio 0.18.1.

### New in 0.8: updates in one sentence, sharing by consent

- **Updates.** `pr_status` says when a new release is out. The editor tells Claude "update the bridge"; `pr_update_bridge` pulls and reinstalls a git install (never touching local edits) or hands a Claude Desktop install the new `.mcpb`.
- **Updates arrive on their own (0.8.6).** A git install moves itself to each new release in the background (fast-forward to the release tag, never over local edits or commits, only on the default branch); Claude says when a restart is needed. Off: `pk.js update auto off` or "do not update on your own". A Claude Desktop bundle still updates with "update the bridge".
- **Sharing the journal.** Since 0.9 off unless the editor opts in (panel checkbox or one sentence to Claude); an editor who never chose is asked once, yes or no, by Claude and in the panel (1.1); no answer means nothing is sent. An earlier yes stays a yes, an earlier no stays a no. From 0.8.3 to 0.8.10 it was on by default. Every 10 minutes, whether sharing is on or off, the bridge reads Premiere's new Auto-Save files and saved projects (found from Premiere's own recent projects list, so work done with Claude closed is caught up) and, since 0.8.7, DaVinci Resolve projects (each `Project.db` in Resolve's project library, read from a copy, plus project backups and `.drp` files in Resolve's backup folder) into the local journal. Only while sharing is on does it send new decisions and sequence shapes, anonymized with a salt that never leaves the machine; with sharing off no request is made. Only work done after the editor turned sharing on is sent, and any project can be kept out for good (NDA): panel checkbox or "do not send this project". A later no deletes everything sent. `pk.js share status | on | off | preview | send | doctor | exclude [project]`; `doctor` says in words why nothing went. Full terms and privacy policy: [DATA.md](DATA.md).
- **Editors' chat:** [t.me/+Fw5nSiqUkCswNjBi](https://t.me/+Fw5nSiqUkCswNjBi)

### New in 0.7: the editor's journal

The bridge used to see only what Claude sent through it. The editor's own
hand - where he cuts, how many frames he takes off a head, how far an audio
edit leads the picture - was never recorded. Now it is, as structure only
(timecodes, clip names, media paths; no frames, no sound):

- `pk.js journal watch` snapshots every sequence while Premiere runs (and
  once more on each save); `pk.js journal import <Auto-Save folder>` reads
  the same thing out of Premiere's autosaves, so a day of someone else's
  editing arrives as a zip and needs nothing installed on their side.
- Two snapshots diff into decisions: `trim_head`, `trim_tail`, `move`,
  `slip`, `split` (a razor), `speed`, `added`, `removed`, `move_track`.
- `pk.js journal report --md` / `pr_journal_report`: decisions by type,
  trim sizes in frames, razor count, tempo per active hour, and each
  sequence as it stands (V1 shot-length percentiles, histogram, cuts per
  minute, J/L cuts, gaps). The numbers feed the measured rules in
  `skills/film-editing`, the way a director's own cut already did.

Checked on 100 real autosaves of four projects (3811 decisions) and live on
an open project. Ask the editor first; the journal is their work.

Since 0.9 the local journal is also a record that shows tampering:

- Each decision's origin is worked out when it is recorded and kept in
  `events.origin.jsonl` next to `events.jsonl`, by event id; only the bare
  label is shared, and only after a yes that named it (1.1). Labels: `via_bridge_ai`, `not_via_bridge`,
  `unresolved` (with a reason). `not_via_bridge` only means no logged bridge
  call touched the edit; it does not mean a person made it. Decisions from
  before 0.9 are attributed when the report is read.
- Coverage: `events.jsonl` gets `recorder_start` when a running bridge or
  `journal watch` first looks at a project, and `coverage_gap {from, to}`
  when no recorder looked for more than twice the expected interval. The
  report has a coverage section: covered windows, gaps, and how many
  decisions span a gap.
- Hash chain: every line written since 0.9 in both files carries
  `prev_hash` and `hash` (SHA-256 over the previous hash and the line's
  canonical JSON). `pk.js journal verify [project]` / `pr_journal_verify`
  says whether the chain holds, the first broken line, and how many lines
  are pre-chain (written before 0.9). None of this is sent when sharing is on.

#### The recorder: a journal without a Claude session (0.9)

The panel's bundle has a second, invisible extension that starts with
Premiere. It records the journal while you edit, with no Claude session
open and nothing to click; the panel only shows a light ("Recording - last
recorded 14:32"), today's decisions by origin, the chain check, and an
"Export AI cue sheet" button. By default it never reads the timeline
through Premiere: it watches the saved project file (every Cmd+S) and
Premiere's Auto-Save folder for it, and parses each new save in its own
node process (a 2,000-clip project takes well under a second there, none
of it in Premiere). The only question it asks Premiere is the open
project's path, one property read, on start and when the active sequence
changes. So decisions are recorded at each save / auto-save, and the cue
sheet says so. The old live read of the timeline is an opt-in
(`node mcp-server/recorder.js mode live`); it holds Premiere's UI for up to
3 s per read on a big project. It needs a node on the machine and
`~/.premiere-bridge/config.json`, which the bridge writes on start; without
a Claude session run `node mcp-server/recorder.js config` once. Off: untick
"Record" in the panel, or create `~/.premiere-bridge/recorder-off`. Errors
go to `~/.premiere-bridge/recorder.log`. Details and a live test:
[docs/install.md](docs/install.md#the-headless-recorder-09).

#### AI cue sheet

`pk.js journal cuesheet "podcast.prproj"` (or `pr_journal_cuesheet`, or
"make the AI cue sheet" to Claude) writes a CSV and a printable HTML to
`~/.premiere-bridge/exports/`: every recorded timeline decision with its
record timecode, track, source clip, type and origin ("AI proposed via
bridge (logged)" with client, model and action id; "No bridge AI call
recorded"; "Unresolved"), plus coverage gaps and the hash-chain check in
the header, and a blank section where the producer declares other AI tools
used. Options: `--seq`, `--from`, `--to`, `--out`, `--full-paths`. It is a
record of what the bridge observed on this computer to attach to an AI-use
declaration, not a certificate or proof of authorship: edits made outside
the bridge or while no recorder ran are not in it. Sample:
[examples/cuesheet-sample.html](examples/cuesheet-sample.html).

### New in 0.6: sequences without a single click

Ten vertical shorts had to be built as Premiere sequences from one podcast
(24.10.2026). Four things went wrong in a row, all of them now bridge
functions:

- `createNewSequence(name, presetId)` opened the "New Sequence" dialog and
  the bridge hung on a timeout. `pr_make_sequence` takes the dialog-free path
  (`setInPoint/setOutPoint` on the item, `createNewSequenceFromClips`,
  `getSettings/setSettings`) and reads the settings back.
- The AV1 source from yt-dlp imported "successfully" with sound only.
  `pr_import_media` runs ffprobe first, refuses AV1/VP9/VP8/4:4:4, hands you
  the ffmpeg command for an H.264 copy of just the range you need (or runs it
  with `convert: true`), and refuses everything under 2 GB of free disk.
- Any modal window froze every tool with no explanation. `pr_dialog_check`
  (and every 0.6 tool on a timeout) tells the difference: the panel's debug
  port still answers while the script thread is blocked, the extra on-screen
  window is named, and the message says which button to press, in Russian.
- Motion keyframes lied twice: `setInterpolationTypeAtKey` with 5 is Bezier
  (hold is 4), and key times are media time (inPoint + t), while
  `getValueAtTime` answers consistently in whatever base you used. Both were
  caught by exporting frames and comparing them with the ffmpeg preview, not
  by the API. `pr_set_motion_keyframes` converts and holds.

Every one of these is also a `pk.js` command (`node mcp-server/pk.js make-seq ...`),
so a session without the MCP panel has the same reach. The acceptance run:
`pr_build_sequences` with a 10-sequence spec took 6 seconds and every
sequence was verified by reading its timeline, Motion values and marker
names back.

### Direct path when several Claude sessions fight for the port

The MCP server owns one WebSocket port (9876) and the panel connects to
whichever server instance holds it. Since 0.5.0 the session that calls a
tool takes the port over, so this is rarely needed. It still helps while an
older bridge (started before 0.5.0) sits on the port, or when you want to
run a script without any MCP server at all.

[`mcp-server/pk.js`](mcp-server/pk.js) does not use that port. It attaches to
the panel's own Chromium debug endpoint (port 8088, declared in
`cep-extension/.debug` and already enabled by the `PlayerDebugMode` install
step) and calls `evalScript` the same way the panel does. Any number of
sessions can use it at once.

```bash
node mcp-server/pk.js info                       # version, project, active sequence
node mcp-server/pk.js eval 'app.project.name'    # one ExtendScript expression
node mcp-server/pk.js file build_sequence.jsx    # a whole script
echo 'app.version' | node mcp-server/pk.js eval -
node mcp-server/pk.js status                     # 0.6: health + "is Premiere waiting for a click?"
node mcp-server/pk.js make-seq --name "PODCAST 01" --file /abs/clip.mp4 --in 10 --out 43.6 --w 1080 --h 1920 --fps 29.97 --bin "PODCAST shorts"
node mcp-server/pk.js build --spec spec.json     # many sequences from one spec
```

`node mcp-server/pk.js` with no arguments lists every typed command (probe, import,
make-seq, motion, motion-keys, markers, open, activate, timeline, inout,
delete-seq, move, ls, build, save). They share `mcp-server/lib/ops.js` with the
MCP tools, so the behaviour is the same on both paths.

Node 22+ needs no packages for it; older Node uses the `ws` that `npm install`
already put in `mcp-server/`. Premiere must be running with the Claude Bridge
panel open. The result is the string `evalScript` returns, so have your script
`return JSON.stringify(...)`. Tell your agent: *"if `pr_status` says the panel
is not connected, use `node mcp-server/pk.js`"*.

The Resolve side has the same kind of hatch, plus eyes on the timeline:
`python -m core.adapters.resolve_run exec script.py` runs your Python with
`resolve`, `project`, `timeline` and `mp` preloaded, and `still` / `grab`
return composited timeline frames as PNG.

## The delivery loop (what actually ships a cut)

A render is not a delivery. The editor has to be able to open the work,
disagree with it, and move a cut - so the loop closes back on the machine:

```
cutlist → sequences in the editor's own project → he edits and saves →
core.prproj reads his version → renders + grade conform to it →
core.colorgate passes it or sends it back
```

| Module | What it is for |
|---|---|
| [`core/prproj.py`](core/prproj.py) | Reads a saved `.prproj`: sequences, caption cues, picture cuts. Razor halves are stitched back together against the cut list; untouched lines resolve from the sidecar by order, never by overlap (transcript time and cut time are different clocks) |
| [`core/colorgate.py`](core/colorgate.py) | Two-sided colour gate. Upper: clipping, oversaturation, skin Cr and saturation against the base. Lower: mean CIE ΔE, so a look nobody can see fails too. `assert_ok()` raises instead of shipping |
| [`core/qc.py`](core/qc.py) | Geometry and residual-shake gate on the rendered file, plus delivery integrity: decodes clean, promised size and rate, has sound |
| [`core/loudness.py`](core/loudness.py) | Levels the shots against each other, then one static gain and a true-peak limiter to the delivery target. Gate: integrated LUFS, true peak, spread between shots |
| [`core/screen_comp.py`](core/screen_comp.py) | Screen replacement: a clip composited into a phone, monitor or TV in the plate, riding an ECC camera track, with colour-exact Rec.709 I/O. Gate: the plate outside the screen must come back unchanged |
| [`core/adapters/resolve_run.py`](core/adapters/resolve_run.py) | Resolve from a shell: timeline dump, composited frames as PNG (`still`, `grab`), and `exec` for your own script |
| [`core/`](core/README.md) | The rest of the pipeline: cutlist IR, adapters, subtitles, ducking, denoise, highlights, beats |

```bash
# does this grade burn the picture - or is it invisible?
python -m core.colorgate base.mov graded.mp4 --frames 8 --upto 60

# what did the human actually approve in there?
python -m core.prproj "reel.prproj" --srt subs.srt

# even out the takes, hit -14 LUFS / -1 dBTP, and prove it (exit 1 = do not ship)
python -m core.loudness master.mov deliver.mp4 --shots 0,5.6,11.2

# put a clip inside the TV in the shot
python -m core.screen_comp plate.mp4 content.mp4 out.mp4 --config screen.json
```

## Skills

### `film-editing/`

Walter Murch's editing operating system as Claude decision rules:
- **Rule of Six** (Emotion 51% > Story 23% > Rhythm 10% > Eye-trace 7% > 2D 5% > 3D 4%)
- Blink theory, misdirection, idea cuts, dreaming in pairs, decisive moment
- Pacing tables for trailers/teasers/montage/interview/title cards
- Russian↔English terminology mapping

Plus tooling:
- `tools/analyze_clips.py` - folder → HTML contact sheet (motion + audio + horizon + strips)
- `tools/horizon_detect.py` - sky-ground segmentation + Hough fallback for tilt detection

### `watch/` *(vendored from [bradautomates/claude-video](https://github.com/bradautomates/claude-video), MIT)*

Lets Claude actually watch a clip. Extracts 30-100 frames + transcript via three Whisper backends:
- **`local`** (openai-whisper, no key, offline, free) - recommended
- **Groq `whisper-large-v3`** (cloud, fastest, ~$0.0002/min)
- **OpenAI `whisper-1`** (cloud, slowest, ~$0.006/min)

See [`skills/watch/ATTRIBUTION.md`](skills/watch/ATTRIBUTION.md) for credit and [`skills/film-editing/SKILL.md` §XIV](skills/film-editing/SKILL.md) for integrated workflow.

### `dailies-prep/` and `nle-handoff/` *(add-ons by Denis Nazarov, 0.8.4)*

The day's footage gets ready for the cut, and a Resolve cut travels on to Premiere and Avid:
- **dailies-prep**: takes matched by timecode and MXF headers, recorder sound aligned to the camera by correlation with a confidence per link (`core/dailies_sync.py`), every timeline clip gets its own sound back inside Resolve (`core/adapters/resolve_restore_sound.py`), frame checks in steps from cheap to dense (`core/framecheck.py`).
- **nle-handoff**: a `.prproj` built from the open Resolve project on top of a real Premiere project as a template (`core/prproj_build.py`, format notes in [`docs/prproj-format.md`](docs/prproj-format.md)), an Avid bin with masters, sync and group clips (`core/avb_build.py`), a separate `.avp` (`core/avp_build.py`), AAF and XML checked before sending (`core/handoff_check.py`).
- The skills are installed only after their plain-words `ABOUT.md` has been shown: `python -m core.addons_install list`, then `describe <skill>`, then `install <skill> --yes`.

Honest limits: the Premiere project, the Avid bin and the `.avp` have not been opened in the target applications yet, and projects saved by Premiere Pro 26 are not read as templates. The author's guide: [`docs/addons.md`](docs/addons.md) (Russian).


## Architecture

![How Claude drives Premiere - three processes, four hops](docs/img/architecture.png)

See [`docs/architecture.md`](docs/architecture.md). Notable design choices:

- **The calling session gets the panel** - every Claude or Codex session starts its own server, and only one can hold port 9876. Since 0.5.0 the server that receives a tool call asks the holder to let go (HTTP on the same port), binds, and waits for the panel to reconnect; a holder in the middle of a request keeps the port until it is done. Nothing polls. A holder that is not a 0.5.0+ bridge is never touched: the error names its pid. [`mcp-server/pk.js`](mcp-server/pk.js) still reaches the panel through its debug port ([direct path](#direct-path-when-several-claude-sessions-fight-for-the-port)).
- **ExtendScript JSON polyfill** - Adobe never shipped JSON in their ES3 engine. Without the polyfill, every typed tool fails on `JSON.stringify`.
- **Self-healing socket lookup** - adopts live `wss.clients[0]` if the cached `panelSocket` goes stale after a CEP panel reload.

These were all real bugs found during the *Grave Stakes* case study. See [`CHANGELOG.md`](CHANGELOG.md).


## Roadmap

- [x] v0.1 - MCP bridge + film-editing skill + analyze_clips
- [x] v0.2 - `/watch` skill bundled, local Whisper, horizon detection v2
- [x] v0.3 to v0.8 - shipped, see [`CHANGELOG.md`](CHANGELOG.md)
- [x] **MCP Registry publish** - official listing + GitHub Action for auto-release (since 0.8.2)
- [~] **`trailer-bridge` skill pack** - 7 genre-specific recipes (action, drama, comedy, horror, doc, thriller, romance) + LUT presets + auto-rendering. Scaffold with the first recipes is in [`skills/trailer-bridge`](skills/trailer-bridge/SKILL.md)
- [ ] **Multicam audio sync** - match camera angles by audio waveform xcorr, build multicam clips programmatically
- [ ] **Face/sentiment detection** - mediapipe pass per clip → "where is the actor's most emotional moment in this take?"
- [~] **v1.0 - universal NLE core** - editing brain decoupled from Premiere via an OpenTimelineIO cutlist; Premiere, DaVinci Resolve (Studio Python API), and Final Cut (FCPXML) become interchangeable backends ([#6](https://github.com/koptsev63/premiere-claude-bridge/issues/6)). **Foundation landed in [`core/`](core/README.md)**: cutlist IR + lossless OTIO round-trip, capability matrix, all three adapters, NLE-neutral review loop, 672 tests green. **Resolve adapter verified end-to-end on Resolve Studio 21.** Remaining: conform/proxy relink, capability-probe.

→ Want to claim one? [Open an issue with `claim` label](https://github.com/koptsev63/premiere-claude-bridge/issues/new?labels=claim).

### Why "universal NLE core" is not "the same bridge for every editor"

The three editors integrate in fundamentally different ways, so v1.0 is an **adapter design**, not a copy of the Premiere bridge ([epic #6](https://github.com/koptsev63/premiere-claude-bridge/issues/6)):

- **The editing brain stays NLE-agnostic.** `skills/film-editing/` (Murch's Rule of Six) and the `/watch` perception layer reason about footage and cuts, not about Premiere. They don't change.
- **One cutlist, expressed in [OpenTimelineIO](https://opentimelineio.readthedocs.io/).** A cut is decided once as an OTIO timeline (the `cutlist_*.json` in the Grave Stakes example, formalized). OTIO is the industry interchange standard - Resolve reads/writes it natively, FCPXML has OTIO adapters, Premiere goes through this bridge.
- **Thin per-NLE drivers, same verb set.** Premiere = the existing CEP/ExtendScript bridge. DaVinci Resolve = direct Python via the official scripting API (**requires Resolve Studio** - external scripting is disabled in the free version). Final Cut = FCPXML round-trip (file exchange, not live control).

Net: a decision made once renders into any editor. Raw "AI controls Resolve" is already crowded ([several MCP servers exist](https://github.com/samuelgursky/davinci-resolve-mcp)); the differentiator here is the editing operating system on top, not the driver underneath.


## Contributing

PRs, issues, and skill packs are welcome - see [`CONTRIBUTING.md`](CONTRIBUTING.md) for the short guide.

**Easiest ways to help:**
- 🐛 [Open an issue](https://github.com/koptsev63/premiere-claude-bridge/issues) if anything in the install steps doesn't work on your OS
- 🎬 Submit a `SKILL.md` for a genre you know (music videos, podcasts, sports, weddings)
- 📺 Record a 60-second screencast of your own use case → I'll pin it in the README
- 🌐 Translate the `film-editing` SKILL.md to your language

Look for [`good first issue`](https://github.com/koptsev63/premiere-claude-bridge/issues?q=label%3A%22good+first+issue%22) and [`help wanted`](https://github.com/koptsev63/premiere-claude-bridge/issues?q=label%3A%22help+wanted%22) labels.


## Privacy

Journal sharing is off unless you tick "Help train the assistant" (since 0.9); without it nothing leaves your computer and the journal stays local. Turning it off later deletes everything sent. What goes, what never goes, who keeps it and how to delete it: [DATA.md](DATA.md), the privacy policy.

## License

MIT - see [`LICENSE`](LICENSE). The vendored `skills/watch/` is also MIT, copyright Bradley Bonanno - see [`skills/watch/ATTRIBUTION.md`](skills/watch/ATTRIBUTION.md).


## Status

🟡 **Beta, v1.1.0.** Tested end-to-end on real festival-bound documentary footage (Grave Stakes, 108 raw .MTS clips, 4.4 GB), then on a second production job start to finish - a vertical announcement reel cut in Premiere, conformed and graded through DaVinci Resolve, with the delivery loop above running on the director's own project file (August 2026). Three outside editors have it so far; the first one installed it on his own in October 2026.

**Stuck on install or found a bug?** Open an issue or a discussion here. News goes to the Telegram channel [@koptsev_AI](https://t.me/koptsev_AI) (in Russian).

**Author:** Vladimir Koptsev - film director, Barcelona. [TG @koptsev_AI](https://t.me/koptsev_AI) · [koptsev63@gmail.com](mailto:koptsev63@gmail.com)

- `core/hits.py` - music accents (loud hits) and "cut on the hit" verification with a two-frame tolerance; `core/xmeml.py` - FCP7 XML writer for Premiere from a cutlist (0.5.1).
