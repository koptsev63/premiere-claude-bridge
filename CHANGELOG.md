# Changelog

## [1.1.1] - 2026-12-25

A no that holds on a busy machine too, and a stricter panel port.

### Security
- The panel port 9876 now accepts only the panel (Origin `file://`). Before,
  a local program that sent no Origin could also connect, take the panel's
  place and switch journal sharing on. This is not a password: a program on
  the same computer can still write that Origin itself.

### Fixed
- A no, or an excluded project, is no longer lost when several bridges write their
  settings at once on a busy machine. Before, a bridge that could not get the
  lock in half a second could put its older copy, with the yes, over a fresh no.
- OTIO export: a clip whose source starts before the media's first frame gets
  a start of zero; the frame as read is kept in the clip's metadata
  (`source_start_frame`).

## [1.1.0] - 2026-12-24

Easier to install, a journal that names edits correctly, and a no that holds.

### Added
- `node install.mjs` installs the bridge in one step on macOS and Windows:
  libraries, the Premiere panel, the setting that lets Premiere load it, Claude
  Code, and a test of the server. It says each step first, backs up a panel
  folder that is already there, leaves another copy of the bridge alone, and can
  undo itself (`--dry-run`, `--replace`, `--copy`, `--uninstall`).
- The Claude Desktop bundle (`.mcpb`) now contains the panel. Ask Claude to
  "install the Premiere panel" (`pr_install_panel`): it says what will change and
  does it after your yes. A newer panel is offered after an update.
- `node mcp-server/server.js --check` says what is ready and what is missing.
- Tests run on Windows, macOS and Linux.

### Changed
- An editor who never chose about sharing is asked, once: "May the bridge learn
  from the way you edit?", yes or no, by Claude and in the panel (two equal
  buttons, Russian or English). The default does not change: without a yes
  nothing leaves the machine. An editor who already said yes or no is not asked.
- Sharing carries one mark per decision: `via_bridge_ai`, `not_via_bridge` or
  `unresolved`. It goes only after a yes to a text that names it. A yes from
  before this version covered less: sharing goes on as before, without the mark.
- A ripple goes as one `shift` row instead of one row per clip, shapes carry
  `sequenceID`, times are whole seconds. DATA.md lists every field sent, and a
  test holds it to that.
- DATA.md: the legal basis for what is sent after a yes is consent; legitimate
  interest remains only for what 0.8.3-0.8.10 sent by default.
- "Panel not connected" now says whether the panel is missing or only closed.
- Updates download the libraries first; if that fails, the old version stays and
  the bridge tries again. The dialog check keeps its file in `~/.premiere-bridge`.

### Fixed
- The journal compares two saves correctly. A duplicated sequence is reported as
  added instead of being compared with its original. Identical clips that shift
  together are moves, not a split plus removals. A ripple trim of the head is
  `trim_head` (it was `changed`, so counts said editors mostly trim tails); trims
  are decided by the source edges. New fields: `ripple`, `shiftFrames`. Unknown
  in and out points are null. Rows already in a journal keep their old names.
- A no to sharing holds. A deletion the server has not confirmed is kept, shown
  and repeated every 10 minutes, also with sharing off; a no during a send is
  always followed by a deletion; an older bridge on the same machine cannot undo
  a no or a kept-out project. Work done while a project was kept out never goes.
- The panel names the project it keeps out and says when a click was not saved.
- An interrupted send continues where it stopped. A Premiere save read out of
  order no longer counts twice.
- Auto-saves with the same file time (a copied or synced folder) are all read;
  past the sixth they used to be skipped for good.
- Clip speed is read from Premiere and from the project file. Before, a real speed
  change was not recorded at all, and a trim made by a script was called one.
- If Premiere quit in the middle of a call, the bridge took the next Premiere for
  busy and refused every call. Now the call ends at once.
- The panel shows the question about sharing on top, where it can be seen.
- The docs promised Premiere 2024. The panel needs 2025 (v25) or newer.
- Windows: updates can start npm, processes are looked up with Windows tools,
  Node.js is found in more places, and the home folder is left out of an AI use
  record. Not yet confirmed with a real Premiere on Windows.
- Bridge processes are recognised on systems whose language is not English.

## [1.0.0] - 2026-12-22

An open, vendor-neutral record of AI participation in editing, for producers,
funds, festivals and insurers. It is made for a film that is already edited,
from its saved states. The assistant editor stays as it was.

### Added
- AI use record: `pk.js journal declare <Auto-Save folder | .prproj ... |
  .drp | Resolve Project.db or project folder | project name> [--as name]
  [--out dir] [--agent-logs] [--no-bridge-log] [--no-otio]` and the MCP tool
  `pr_journal_declare` (`lib/declare.js`). Retrospective: it reads the saved
  states of an edit (Premiere auto-saves and project files, Resolve project
  databases, project backups and `.drp` exports), rebuilds the decisions from
  save to save and works out the origin of each. Nothing has to be installed
  while the film is edited. `--as` merges several files into one project
  history (versioned Resolve projects). The record builds a hash-chained
  journal of its own; the editor's journal is never touched. Default output:
  `~/.premiere-bridge/exports/declaration-<project>-<date>/`.
- `declaration.md`, the producer's sheet: 1 About this record; 2 Use of AI in
  the edit as recorded, in the columns of the Goya 2027 rules art. 3.4.3
  (Phase, Nature (observed), Purpose (producer), Tool (as logged)) with empty
  rows for AI use the record cannot see; 3 Declaration for the Spanish
  cultural certificate (Orden CLT/641/2025): two unchecked boxes and a
  signature line for the producer, quoting the Orden's wording ("no ha sido
  creada íntegra y exclusivamente por inteligencia artificial generativa",
  "intervención humana relevante"), with the sentence "This program makes no
  statement about human involvement"; 4 What the record saw and did not see:
  counts by origin and reasons, time matches split into strong (window
  between saves of an hour or less) and weak, what became of the decisions
  made by AI calls through the bridge and of time-matched ones (kept,
  changed later, removed later), time coverage between saves, what was
  already in the first saved state, agent log files not read in full, things
  never observed (effects, colour, audio mix, whether footage was
  AI-generated, AI tools that keep no log on this computer, who sat at the
  keyboard); 5 Integrity; 6 Decisions made by AI calls through the bridge;
  7 (with `--agent-logs`) Decisions with a time match to an AI agent's call,
  not attributed. When no decision has an AI origin or a strong time match,
  the Goya table says "Origin cannot be determined for N of N decisions"
  (when that is so) and whether agent logs were read.
  Also `declaration.json` (everything, every decision, source files with
  SHA-256, record digest), `decisions.csv` and `journal/`.
- Origin `other_agent_window` (`lib/agentlogs.js`), only with
  `--agent-logs`: a Claude Code (`~/.claude/projects/**/*.jsonl`) or Codex
  (`~/.codex/sessions/**/*.jsonl`) session log on this computer shows a call
  to an editing tool of this editor in the same window between two saves.
  Time match only: the call may have been on another project, or undone.
  Counted: MCP servers whose name says Premiere, Adobe, Resolve or DaVinci,
  and shell commands driving Resolve scripting, `pk.js` editing commands or
  `osascript` to Premiere; read-only tools (`get_*`, `list_*`, `status`,
  `ping` and the like) are ignored. Kept: agent, session id, time, tool name
  and a short label; never prompts, code or command text. Local only.
  Only strong time matches (window of an hour or less) go into the Goya
  table, and there as "Time match, not an attributed edit"; weak ones are
  counted in section 4. Logs are read as a stream, so no file is skipped for
  its size; a line over 64 MB is passed over and the sheet says so.
- OpenTimelineIO export (`lib/otio.js`): one `.otio` per sequence, plain OTIO
  JSON (Timeline.1, Stack.1, Track.1, Clip.2, Gap.1, ExternalReference.1).
  Provenance under metadata key `premiere_claude_bridge`, schema
  `pcb.provenance/1`: at timeline level project, sequence, counts by origin,
  record head hash and a statement; per clip the decisions on this clip's
  source fragment (id, time, type, origin, reason, tool, fate, event hash).
  119 files with 13,238 clips read back by opentimelineio 0.18.1.
- `pk.js journal declare --check declaration.json` (and `check` in
  `pr_journal_declare`): re-checks the record digest, the journal's hash
  chain and head hash, the CSV and OTIO hashes, and the SHA-256 of each
  source file still on disk. An integrity check, not a signature: whoever can
  rewrite every file can rewrite the hashes. The sheet advises sending the
  record digest to someone else (production email, notary) when it is made.
  A missing sheet, CSV or OTIO file fails the check.
- `declaration.json` keeps paths relative to the record (`journal`,
  `otio/...`) and writes paths under the home folder as `~/...`.
- Docs: `docs/declaration.md` (user guide), `docs/ONE-PAGER.md`.

### Changed
- README: the project is presented first as the AI use record for a
  finished film; the assistant editor follows as the second part.
- Origins in the record: `via_bridge_ai`, `other_agent_window`,
  `not_via_bridge`, `unresolved` (with a reason). `not_via_bridge` still
  means only that no logged bridge AI call made the edit. There is no
  "human" label.
- `pr_journal_declare` is not counted as a timeline tool in the bridge's AI
  action log.
- Version 1.0.0 in `package.json` and the `.mcpb` manifest.
- DATA.md: a paragraph on reading Claude Code and Codex session logs for the
  record (switched on by `--agent-logs` or `agentLogs`, so an AI agent can
  switch it on too; local only; what goes into the record).

Checked on the director's own teaser project (Premiere 26): 20 auto-saves
from 9 Sep to 6 Oct 2026, 29 sequences, 847 decisions in about 7 s; with
agent logs, 771 of them in windows where a Claude Code session called
editing tools (time match only; 392 strong, 379 weak). A whole Auto-Save folder of 107 auto-saves
of 18 projects read in about 50 s including 18 GB of agent logs. Resolve 21:
five saved versions of one episode project merged with `--as`, 4 decisions.
267 JavaScript tests pass, Python core tests pass.

## [0.9.0] - released as part of 1.0.0

Nothing leaves the machine unless the editor opts in, and the local journal
runs regardless of sharing.

### Changed
- The local journal no longer depends on sharing. Every 10 minutes the
  autopilot reads new Premiere autosaves and saved projects and DaVinci
  Resolve saves into the journal on this machine, whether sharing is on or
  off. Before, the whole round was skipped while sharing was off. Only the
  send to the receiver waits for the editor's yes; with sharing off no
  request is made.
- Sharing is opt-in: on only after an explicit yes (panel checkbox
  "Help train the assistant", `pr_share consent=true`, `pk.js share on`).
  **Behaviour change for existing users who never chose:** under 0.8.3-0.8.10
  they were sharing by default; after this update sending stops. What was
  sent in that period stays on the receiver until the editor says no
  (`pr_share consent=false`, or ticking and clearing the checkbox), which
  deletes it. An explicit earlier yes stays a yes, an explicit no stays a no.
  Opting in starts from that moment: work done while sharing was off never
  goes. `consentVersion` sent with each batch is now 3.
- `pr_status` tells an editor who never chose, once, that nothing leaves the
  machine, the journal stays local, and how to opt in (replaces the 0.8.3
  "on by default" notice; editors who heard the old notice hear the new one
  once). The panel hint and state lines say the same; `pr_share doctor` says
  whether sharing is off by default or by the editor's no.
- Sharing drops `id`, `prev_hash` and `hash` from every row and never sends
  `recorder_start` / `coverage_gap` lines; `events.origin.jsonl` is never
  read.

### Added
- The local journal records the origin of each decision when it is recorded:
  `events.origin.jsonl` (local only, never read for sharing) holds
  `origin` (`via_bridge_ai` / `not_via_bridge` / `unresolved`),
  `origin_reason` and `action_ids` by event id. Every new decision row in
  `events.jsonl` gets a random `id`. `pr_journal_report` / `pk.js journal
  report` use the recorded origin and work out the rest (decisions from
  before 0.9) at report time, and say how many of each. `not_via_bridge`
  still means only that no logged bridge call touched the edit, not that a
  person made it.
- Coverage markers in `events.jsonl`: `recorder_start` the first time a
  running bridge server (its 10-minute autopilot round counts as a look at
  every project whose saves it reads) or `pk.js journal watch` looks at a
  project, and `coverage_gap {from, to}` when a look comes more than twice
  the expected interval after the previous one. One-off snapshots and
  imports are not recorders. The report gains a "coverage" section: covered
  windows, gaps, and decisions whose window reaches outside covered time.
- Hash chain: every line written to `events.jsonl` and
  `events.origin.jsonl` carries `prev_hash` and `hash` = sha256(prev_hash +
  canonical JSON of the line without those fields); `<file>.head` keeps the
  last hash, so lines cut off the end show too. Lines from before 0.9 are a
  pre-chain segment (the first chained line's `prev_hash` covers their text);
  lines without a hash written later by an older bridge are counted.
  `pk.js journal verify [project]` (all journals if none) and the MCP tool
  `pr_journal_verify` report: chain ok, the first broken line and why,
  pre-chain line count.
- AI cue sheet: `pk.js journal cuesheet [project] [--seq name] [--from ISO]
  [--to ISO] [--out dir] [--full-paths]` and the MCP tool
  `pr_journal_cuesheet` write `cuesheet-<project>-<date>.csv` and `.html`
  (default `~/.premiere-bridge/exports/`): the journal's timeline decisions
  laid out like a music cue sheet, for a producer to attach to an AI-use
  declaration. One row per decision: sequence, record timecode in/out
  (non-drop unless the sequence is marked drop-frame), track, source clip
  (file name, full path on request), decision type, origin in plain words
  ("AI proposed via bridge (logged)", "No bridge AI call recorded",
  "Unresolved"), AI client, model, client version and action id for logged
  AI calls, fate, event time and hash. The header gives the period,
  recorder coverage windows and gaps, the hash-chain result (OK, broken at
  line N, pre-chain lines) and head hash, and counts by origin and type.
  The HTML is a single printable A4 page set with no scripts or external
  assets, and a blank section for other AI tools the producer declares
  (tool, phase, nature and purpose) with a signature line. It is a record
  of what the bridge observed on this computer, not a certificate or proof
  of authorship, and says so in the document. Sample:
  `examples/cuesheet-sample.html`.
- Headless recorder: a second, invisible extension in the panel's bundle
  (`com.koptsev.claude-bridge.recorder`, AutoVisible false, starts on
  Premiere's ApplicationActivate). It keeps the local journal while the
  editor works, with no Claude session open and nothing to click.
  **File-based by default:** it never reads the timeline through
  ExtendScript (which runs on Premiere's main thread). It watches the
  project file and Premiere's Auto-Save folders for that project, and
  parses each new save in its own node process with the `journal import`
  parser. The only ExtendScript call is `app.project.path` on start and on
  `onActiveSequenceChanged` (at most once per 30 s, 3 s wait, 10 min
  back-off); without an answer the project is found from its new saves.
  `recorder_start` carries `mode: "file"`; a look is a check of the files
  every 60 s. Status in `~/.premiere-bridge/recorder-status.json`
  (`lastParseMs`, `maxParseMs`, `lastIngest`, `pathAsks`), errors to
  `~/.premiere-bridge/recorder.log` only. No dialogs.
- Live mode, opt-in only (`node mcp-server/recorder.js mode live`,
  `config.json` `recorder.mode`): the earlier time-bounded read of the open
  timeline after change events and every 60 s. A live test on a real
  project (Premiere 2026) showed reads failing at the 3 s limit and up to
  15 s per read, i.e. a frozen UI, which is why it is no longer the default.
- Cue sheet and report: a granularity line, "recorded at each project save /
  Premiere auto-save" for file-based recorders (and the server's autopilot),
  "recorded at each look at the open timeline" for live ones.
- Origin `not_via_bridge` with `origin_reason` `bridge_server_not_running`:
  the recorder lists bridge processes (`server.js`, `pk.js`, any version or
  clone, plus `.ai-server-*` markers) every look and keeps
  `journal/.bridge-presence.json`. If it watched the whole window between
  two snapshots, no bridge process was alive in it and no call is logged,
  no bridge AI call was possible. Applies before tracking started too.
  Everything less certain stays `unresolved`.
- Off switch: the panel's "Record" checkbox, `node mcp-server/recorder.js
  off|on`, or the file `~/.premiere-bridge/recorder-off`; while it exists
  the recorder reads no file and asks Premiere nothing.
- Panel "Journal" view, first in the panel: a recording light (green when
  the recorder is alive and looked at the timeline in the last 3 minutes)
  with "last recorded HH:MM", today's decisions by origin, the hash-chain
  check, and "Export AI cue sheet" (writes the cue sheet for the open
  project and opens `~/.premiere-bridge/exports/`). The connection block
  is unchanged below it; the default panel height is 380 px.
- `~/.premiere-bridge/config.json` (bridge folder and node binary), written
  by the MCP server on every start and by `node mcp-server/recorder.js
  config`. The CEP pages fall back to the `mcp-server/` next to a symlinked
  `cep-extension/` and to the usual node locations.

### Changed (recorder)
- `ops.recordLiveSnapshot` split out of `journalSnapshot`; a recorder read
  that finds the timeline unchanged marks the snapshot verified like a
  `live` one does (`ai-verified.json`).

### Fixed
- Recorder status counted decisions written by an older bridge (no event id,
  so no record-time origin) as `unresolved`; their origin is now worked out
  like a report does, with the reason kept (`unresolvedReasons`).
- `.prproj` parsing skips effect components and parameters (most of a real
  project, never on the path from a sequence to a clip's media): same
  result on 22 real files, a 2,000-clip project parses ~6x faster.
- Test: the "sequence too big to read" origin test is deterministic (a
  virtual clock in the fake Premiere instead of a wall-clock busy wait); it
  failed intermittently on a loaded machine. Code unchanged.

## [0.8.10] - 2026-11-20 - the measurements were audited against a viewer

Three days of real use, then an audit. An editor looked at every cut the motion
tool had flagged on six real edits: 14 flags, none of them a bump a viewer would
feel. In the same days four videos passed every measurement and were still
rejected by the director, for things nothing measured: a frozen frame, a shot
used twice, stutter, a squeezed picture. This release fixes both sides: flags
that cried wolf, and defects nobody looked for.

### Added
- `core.defects` (new): defects a viewer sees. Freeze on live picture (a title
  or logo held on a flat card is fine; a freeze that runs into a cut is named as
  "segment longer than its source clip"), the same shot used twice (dHash),
  stutter from repeated frames (24 fps footage on a 30 or 60 fps timeline),
  pixels that are not square (anamorphic storage that lands on a standard frame
  is a warning, anything else fails), audio cut off at the end of the file.
  One ffmpeg pass, about 1-4 s per minute of 1080p. CLI:
  `python -m core.defects VIDEO [--cuts ...] [--json]`, exit 1 on a FAIL.
- `core.highlights.edit_points()`: one cut list for every tool. A burst of
  scene-detect hits under 4 frames apart (flash, strobe, glitch) is one event,
  and a dip to black counts as a cut (`dip_cuts`, ffmpeg blackdetect).
  Cross-dissolves are still invisible to detection; the tools now say so.
- `core.rhythm_gate`: `--cuts` (judge the same cuts as the other tools),
  `--fps` read from the media file by default, and a warning instead of a quiet
  pass when a file longer than 20 s shows no hard cuts.

### Changed
- `core.motion`, recalibrated on the audit:
  - a window never crosses into the neighbouring shot (0.3 s shots were
    measured across a second cut);
  - sides that are not a shot in motion are not judged and say why: dark or a
    title card, flat field, flash, fade, fast zoom or effect, too short;
  - `direction flip` needs both sides at 0.10 frame widths per second or
    faster, moving one way across the window; slower opposite motion is
    `weak opposite motion`; a camera move against a subject move is
    `mixed motion`;
  - `eye jumps` needs a subject of 5% of the frame on both sides, holding its
    place, off the frame edge, 0.42 of the diagonal apart (was 0.35);
    otherwise `eye unsure`;
  - repeated frames are taken out before speed is computed (a 24 to 60 fps
    conform used to read 2.5x too fast); variable frame rate files are read
    by timestamp (frame index is not time x fps there);
  - the report ends with `flagged: N of M @ times`.
  On the six audited edits: 20 flags before, 0 after. On cuts built to be wrong
  (a shot continued by its mirror image): 3 of 3 with clear motion are flagged.
- `core.loudness --check`: a FAIL now says what closes the gap (gain if the
  peak has headroom, the limiter if it does not) and the command. The gate
  itself is unchanged.

### Fixed
- `core.motion --sheet` on a file with no cuts raised `RuntimeError` instead
  of reporting "no cuts" (13 crashed acceptance runs in three days).
- `core.tests`: `test_rhythm_gate`, `test_media_gate` and `test_defects` are
  now part of `python -m core.tests`; a duplicated import is gone.
- `mcp-server` test for the VP9 copy no longer fails when the disk is under
  the copy reserve (that is the gate working).

## [0.8.9] - 2026-11-17 - motion at the cuts

The editing brain saw stills, not motion. A cut on movement, a kept screen
direction and the viewer's eye landing where it already was are now
measured, the same way 0.8.8 measures cuts against the drums.

### Added
- `core.motion` (new): motion at cuts, measured with optical flow, numbers
  only. For every cut the 0.4 s before and after is run through Farneback
  flow at 320 px; a RANSAC similarity fit gives the camera (pan, tilt, zoom),
  the residual gives the subject (share, centroid, direction, speed). Each cut
  gets a verdict (action continues, direction flip, cut on stop, cut into
  motion, still to still, speed jump, flat) and an eye-trace distance between
  the two subject centroids (eye stays / moves / jumps). CLI:
  `python -m core.motion VIDEO [--cuts 5.24,9.36] [--json] [--sheet out.jpg]`.
  Needs numpy + opencv (imported lazily). Thresholds are engineering
  defaults, not calibrated on a corpus.
  Textureless points (sky, walls) are masked out of the camera fit and the
  subject; two moving sides are compared by the angle of their travel
  vectors (`action continues` / `direction turns` / `direction flip`).

## [0.8.8] - 2026-11-16 - assembly cuts like a live editor

Denis cut a 63 s promo by hand (16.11.2026) and named five rules he
cuts by; the engine now knows them. `core/` only, no new required
dependency: numpy (already optional in core) for the audio and colour
parts; scipy speeds up the median filter when present, with a numpy
fallback.

### Added
- Percussive accents: `core.beats.hpss()` and `percussive_accents()` find
  onsets on the drums only (median-filter HPSS); strings, pads and swells
  no longer count as hits. `strong_accents()` keeps the peaks only (half
  the loudest hit, or 1.6x the track's median onset): a steady ostinato of
  weak ticks sets no accent. `detect_beats()` / the new `analyze_samples()`
  return `perc_onsets`, `accents`, `free_spans`, `beat_strength` and
  `tempo_source`.
- Tempo from the autocorrelation of the full-mix onset strength
  (`tempo_autocorr()`), with an octave rule that folds an ambiguous tempo
  into 70-140 BPM, then `refine_grid()` for tempo and phase. On the TW hero
  track (Suno, by hand 96.1 BPM) the old IOI vote said 185, a drum-only
  vote 199; now 96.08. An unclear periodicity falls back to the IOI vote.
- `core.rhythm_gate --music TRACK`: every cut must land on a drum hit; a cut
  in a span with no drums (free span) is free unless it breaks the pulse
  (a shot under half a beat, or a cut 1-3 frames before a strong hit).
  In a fast series a cut on a weak beat or the bar-end fill fails.
- Beat strength per beat ("strong" on 1 and 3, "weak", "fill");
  `snap_cutlist_to_beats(..., strengths)` snaps to strong beats only.
- `core.taste` (new): a fast series as a phrase (impact shot first, last
  shot links to the next one, no repeated content) and neighbouring shots
  that differ in dominant hue rather than brightness. `core.variants`
  orders its ACTION run this way when clips carry tags, motion or hue.
- Two-hit titles: `Overlay.hits`; `align_to_strong_beat()` puts the second
  hit on the nearest strong beat.

### Known limits
- No tagging model: series rules use whatever tags, subject, motion and hue
  the caller supplies and skip what is missing.
- Accent times sit about one STFT hop (12 ms) early on sharp clicks; the
  gate forgives under one frame early.

## [0.8.7] - 2026-11-15 - sharing learns from DaVinci Resolve too

An editor cut a promo in DaVinci Resolve 20.3 with "Help train the
assistant" ticked, and nothing reached the receiver: the bridge only knew
Premiere.

### Added
- `lib/drp.js` reads a Resolve project into the same snapshot shape as a saved
  `.prproj` (sequences, tracks, clips with start/end on the timeline and in/out
  in the source in seconds, media path), so the journal, the diff and sharing
  work unchanged. Two ways in: a `.drp` (zip with `SeqContainer/*.xml`) and a
  `Project.db` (SQLite: Resolve's own project library and its project backups,
  which are copies of it). The timeline start (01:00:00:00) is taken off,
  `<In>` with a fractional part rounds to the frame, a reversed or retimed clip
  carries its forward source range (`MediaTimemapBA` keyframes).
- Sharing finds Resolve on its own: `config.user.xml` and `dblist.conf` in
  Resolve's preferences (macOS `~/Library/Preferences/Blackmagic Design/DaVinci
  Resolve`, Windows `%APPDATA%\Blackmagic Design\DaVinci Resolve\Preferences`),
  every `Project.db` in the project libraries, and project backups and `.drp`
  files in the backup folder (`~/Movies/Resolve Project Backups` by default).
  Same rules as Premiere: only what was saved after the yes, a project kept out
  by name is not even journalled, no names or paths leave. A Resolve project's
  journal lives apart from a Premiere project of the same name (`<name>.resolve`).
- A `Project.db` is copied and the copy is read; a save in progress (a
  `-journal` file next to it, or the file changing during the copy) waits for
  the next round.
- `pr_share action=doctor` says whether Resolve is found, its version, whether
  Project backups and Live Save are on, how many Resolve projects and backups
  it sees and how many were saved since the yes; a Resolve-only editor is no
  longer told that Premiere is missing.
- Excluding or letting back in a project leaves a mark: a Resolve save older
  than the mark is never read, the first one after it starts a fresh baseline,
  so work done while a project was out never becomes a decision, even when the
  bridge was not running during the exclusion. A backup without a project name
  is not read at all.
- A file extension goes out only when it is a known media type, never the tail
  of a free-text name such as «Mr.Smith».
- `RESOLVE_PREFS_DIR` points the bridge at another Resolve preferences folder
  and switches the default folders off (tests use temporary folders).

### Found on the way
- Resolve 18 and newer keep a local project as `Project.db`, and its "Project
  backups" are copies of that file, not `.drp` (checked on Resolve 21.0.3 and
  in its binary). A `.drp` appears only when someone exports one.
- "Timeline backups" (`Timeline.<stamp>` in the same folder) are a different,
  compressed binary format and are not read.

### Known limits
- Reading `Project.db` needs `node:sqlite` (Node 22.5 or newer); on older Node
  the bridge reads only `.drp` files and doctor says so.
- Network (PostgreSQL) project libraries are not read.
- The Windows paths come from Blackmagic forum answers, not from a Windows
  machine.

## [0.8.6] - 2026-11-15 - updates arrive on their own

Editors stayed on old versions: an update needed the editor to say
"update the bridge", and a fix only reached them when someone remembered to ask.

### Added
- Background updates for a git install: a minute and a half after start, then
  every 6 hours, the bridge moves itself to the latest release tag (never to
  unreleased commits on main), fast-forward only, only from the default branch,
  never over the editor's own edits or commits, one bridge at a time per
  machine (`update.lock`). The panel updates with it (it is a link to the
  repository folder).
- `pr_status` says when a new version is installed and waits for a restart
  (`update.restartNeeded`, `say`): close and reopen Claude and the panel.
- Off and on: `pr_update_bridge auto=false|true` (the editor's "don't update
  yourself"), `node mcp-server/pk.js update auto off|on|now`, or
  `PREMIERE_BRIDGE_AUTO_UPDATE=0`.

### Known limits
- A Claude Desktop bundle (.mcpb) cannot replace itself; it keeps the
  "update the bridge" hint with the download link.
- The running bridge keeps its code until Claude restarts.

## [0.8.5] - 2026-11-14 - sharing finds the editor's projects on its own

An editor cut for days with "Help train the assistant" ticked and nothing
reached the receiver. The bridge learned a project folder only when Claude
asked the open Premiere for it, with the panel connected at that moment; work
done with Claude closed, or in a project Claude never touched, was never read.

### Fixed
- Projects are found from Premiere's own preferences on disk
  (`Documents/Adobe/Premiere Pro/<version>/Profile-*/Adobe Premiere Pro Prefs`):
  the recent projects list and the auto-save location (next to the project,
  in Documents, a custom folder, or Creative Cloud). No Claude, no panel needed.
- The saved `.prproj` itself is read as well as the autosaves, so an editor
  with auto-save off or set elsewhere is still seen. All saves of a project are
  read oldest first, so every diff runs forward.
- A diff whose starting point is from before the yes stays home (DATA.md
  promise: only work after the switch goes).
- A project that does not read no longer fails silently: `lastImportError`
  names the file and the reason; a project with media and no sequence yet is
  not a failure.
- The panel no longer keeps a stale tick when Claude closes: the checkbox greys
  out and says nothing is sent right now and the work is caught up later.
- The bridge reports its real version: `server.js` reads it from
  `package.json` (0.8.4 still called itself 0.8.3 and kept offering an update).
- Several Claude sessions run several bridges on one machine: a lock file keeps
  one autopilot round at a time, so the same work is not sent twice.

### Added
- `share.doctor()`, `pr_share action=doctor`, `node mcp-server/pk.js share doctor`:
  in words, whether sharing works here and why not (Premiere found, auto-save
  on or off, projects found, saved since the switch, last round, last error).
  `pr_status` adds `share.why` while sharing is on and nothing has gone yet.

### Known limits
- The autopilot still runs inside the bridge, that is while Claude is open.
  Work saved with Claude closed is caught up on the next start, as far back as
  Premiere keeps autosaves (20 versions by default) plus the saved project.

## [0.8.4] - 2026-11-05 - dailies prep and NLE handoff add-ons

A set of add-ons by Denis Nazarov, editor of DUALITY and Wild Brigade: the
day's footage gets ready for the cut, and a Resolve cut travels to Premiere
and Avid. Nothing in the bridge is replaced; the set only adds files.

### Added
- `core/dailies_sync.py`: takes matched by timecode and MXF headers, recorder
  sound aligned to the camera by correlation, a confidence report per link
  (`scan` -> `meta.json`, `sync` -> `takes.json`).
- `core/adapters/resolve_restore_sound.py`: every clip of a Resolve timeline
  gets the sound of its own take back, one recorder channel per track; camera
  sound kept, muted or left out. Runs inside Resolve.
- `core/framecheck.py`: frame checks in steps, cheap first (numbers, overview,
  edges), dense sheets around cuts only for a seamless cut.
- `core/prproj_build.py` + `core/adapters/resolve_spec.py` +
  `core/adapters/resolve_prproj_job.py`: a `.prproj` built from the open
  Resolve project on top of a real Premiere project used as a template;
  `docs/prproj-format.md` describes the format.
- `core/avb_build.py`, `core/avp_build.py`: an Avid bin with masters,
  sync clips and group clips; a separate `.avp` and `Settings.xml`.
- `core/handoff_check.py`: AAF and XML checked before sending, tape names
  written in.
- Two skills, `skills/dailies-prep/` and `skills/nle-handoff/`, each with an
  `ABOUT.md` in plain words, and `skills/addons-installer/` +
  `core/addons_install.py`: the skills are installed only after their
  description has been shown (`list` -> `describe` -> `install --yes`).
- Tests `core/tests/test_prproj_build.py`, `test_avb_build.py`,
  `test_avp_build.py` are part of `python -m core.tests`; the parts that
  need a template or `pyavb` skip without them.
- `docs/addons.md`: the author's own guide to the set (Russian).

### Known limits (from the author, checked here on 05.11)
- The Premiere project, the Avid bin and the `.avp` were not opened in the
  target applications yet; structure and references are verified, the first
  run at an editor's desk is the real test.
- `prproj_build` on two projects saved by Premiere Pro 26 (2026) stops
  before writing: `LookupError: template lacks a plain video/audio item or a
  Motion clip` on one, `KeyError: <project.icon.view.grid.order> not found`
  on the other. The template has to be a project saved by the oldest
  Premiere the result must open in; 2026 projects are not read yet.
- Premiere does not receive Resolve grades and effects, volume keyframes and
  fades, transitions, markers, opacity, compound clips or titles; the builder
  reports every one it had to drop.
- Extra Python packages for the set: `numpy`, `av`, `Pillow`, `pyaaf2`,
  `pyavb`. Not installed by the installer.

## [0.8.3] - 2026-11-02 - helping train the assistant is on by default

The owner's decision: "the checkbox should be on by default. So that it
can be turned off".

### Changed
- Journal sharing is on by default. An editor who never chose starts sharing
  from the first run of 0.8.3; only work from that moment goes, never the
  journal or autosaves already on the machine (the 0.8.2 rule).
- An explicit no from 0.8.1 or 0.8.2 stays a no. A no is kept for good and
  survives updates; unticking deletes everything sent, as before.
- Claude tells the editor once that sharing is on and how to turn it off
  (pr_status `share.tellEditor`); the panel says "On by default".
- Lawful basis in DATA.md moves from consent (a pre-ticked box is not
  consent under GDPR) to legitimate interest with the right to object at any
  time (art. 6(1)(f), art. 21). Terms version 2.
- Unticking always asks the receiver to delete when an anonymous id exists,
  also for a bridge that was on by default (before, only after an explicit yes).

## [0.8.2] - 2026-11-02 - safety first: the port, what sharing sends, the registry card

From a review of the bridge from five sides (code, competitors, Adobe's
platform, editors' feedback, distribution), step 1 of the plan.

### Security
- Any web page open in the browser could connect to the panel port 9876,
  take the panel's place, read the ExtendScript sent to Premiere and switch
  journal sharing on. The port now accepts only the panel (Origin `file://`,
  checked live in Premiere 26) and local clients without an Origin; http(s)
  pages and sandboxed frames (`null`) get 401.

### Changed
- Sharing sends only work done after the editor's yes. Before, a yes also
  sent the journal and every autosave already on the machine, older projects
  included.
- Any project can be kept out of sharing for good (NDA): the panel checkbox
  "Don't send this project", `pr_share exclude=true`, `pk share exclude`.
  Work done while it is out never goes, even after it is let back in.
- DATA.md is now the privacy policy, linked from the bundle manifest and README.

### Fixed
- The MCP Registry still offered 0.3.0: server.json was edited by hand and
  pointed at the 0.3.0 bundle. `scripts/server-json.mjs` now writes the card
  from the release file and its sha256, and the workflow publishes it on
  every release (GitHub OIDC, no stored token).

## [0.8.1] - 2026-11-02 - the panel checkbox, checked live

Found by clicking the checkbox in the live panel through the debug port.

### Fixed
- Reading Premiere's autosaves ran in one go; on a big project it held the
  bridge for a long time, so a second click and Claude's commands waited.
  Now six files per round, yielding between them, stopping on a "no".
- A "no" given while a send was running could be overwritten by that send.
  State is now re-read before every write, the "no" is written first, and
  whatever reached the receiver during the send is deleted.

## [0.8.0] - 2026-11-02 - updates in one sentence, sharing by consent

His words (02.11): editors are not coders, "how to update with git pull is
unclear"; few people will send journal folders by hand, so collect
automatically, behind a checkbox like other apps; and a Telegram chat for
editors linked from GitHub.

### Added
- `lib/update.js`, `pr_update_bridge`, `pk.js update [--check]`: "update the bridge"
  pulls and reinstalls a git install, or links the new `.mcpb` for Claude
  Desktop. Local edits stop the update instead of being overwritten.
  `pr_status` carries `update` (latest release, checked twice a day).
- `lib/share.js`, `pr_share`, `pk.js share status|on|off|preview|send`:
  opt-in sharing of the journal. Default off; Claude asks once (`pr_status`
  carries the question), the panel has a checkbox. With a yes, an autopilot
  every 10 minutes reads new Premiere Auto-Save files and sends new decisions
  and sequence shapes. Names hashed with a local salt, paths and texts
  dropped, numbers kept. A later no deletes everything on the receiver.
- Receiver: `https://bridge.204-168-219-232.sslip.io` (EU, no IP logged,
  2 GB cap, rate limit).
- `DATA.md`: what is sent, what never is, retention, withdrawal (RU + EN).
- README: a plain Russian section for editors; editors' Telegram chat.

## [0.7.0] - 2026-11-02 - the editor's journal

His question (02.11): a talented editor is cutting a project with the bridge
right now; can we learn from his work? The bridge logged only its own
commands, never the editor's hand. Now the hand is recorded as structure
(timecodes, clip names, media paths), never frames or sound, with the
editor's consent.

### Added - `mcp-server/lib/journal.js`, `lib/prproj.js`, `snapshotJsx`

- `pr_journal_snapshot` / `pk.js journal snapshot|watch`: every sequence,
  every clip, diffed against the previous snapshot into decisions:
  `trim_head`, `trim_tail`, `move`, `slip`, `split`, `speed`, `added`,
  `removed`, `move_track`, marker and sequence changes. Unchanged = not saved.
- `pk.js journal import <Auto-Save folder>`: the same snapshots out of
  Premiere 26 project files (object graph documented in `lib/prproj.js`:
  Sequence → track groups → tracks → track items → subclip → clip with
  InPoint/OutPoint → media source → Media with the file path). One journal
  per project, ordered by the time in the file name. Nothing to install on
  the editor's machine: a zip of the folder is enough.
- `pr_journal_report` / `pk.js journal report --md`: the hand (trim sizes
  in frames, moves, razors, tempo per active hour) and each sequence as it
  stands (shot-length percentiles, histogram, cuts/min, J/L cuts, gaps).
- Tests: `test/journal.test.js` (every decision type on synthetic cuts,
  storage dedupe, report), `test/prproj.test.js` (a minimal project in the
  real shape, plus a real autosave when present). 81 pass.

### Checked

- 100 autosaves of four projects imported: 92 distinct snapshots, 3811
  decisions; live snapshot on the open podcast project; a real autosave
  reads the same numbers as the live bridge (inPoint 9.977 s).

## [0.6.0] - 2026-10-24 - sequences without a single click

Order of the day (his words, 13:58): "finish the bridge so that I do not have to
keep clicking by hand ... like when you create a sequence". Ten podcast shorts had
to become Premiere sequences; four things in a row needed a click or lied.

### Added - `mcp-server/lib/seq.js`, `lib/ops.js`, `lib/mediagate.js`, `lib/dialog.js`

- 18 new MCP tools, each also a `pk.js` command (same code through `lib/ops.js`):
  `pr_ping`, `pr_dialog_check`, `pr_probe_media`, `pr_import_media`,
  `pr_make_sequence`, `pr_set_motion`, `pr_set_motion_keyframes`,
  `pr_add_markers`, `pr_list_markers`, `pr_open_sequences`,
  `pr_activate_sequence`, `pr_get_timeline`, `pr_get_inout`,
  `pr_delete_sequence`, `pr_move_to_bin`, `pr_list_bin`, `pr_save_project`,
  `pr_build_sequences`.
- Sequence creation without a dialog: `createNewSequence(name, presetId)`
  opened "Create Sequence" and hung the bridge; the bridge now uses
  `setInPoint/setOutPoint` + `createNewSequenceFromClips` + `setSettings`
  and reads the settings, clip counts and borders back.
- Media gate before any import (Node twin of `core/media_gate.py`): ffprobe,
  AV1/VP9/VP8/4:4:4 refused with the ffmpeg command for an H.264 copy of the
  range, 2 GB disk minimum, 5 GB reserve after a copy, footage frame rate
  read back after the import (~0 = sound only).
- "Is Premiere waiting for a click?": the CEF debug port answers while the
  script thread is blocked; the dialog window is named from the Quartz window
  list (Premiere's UI is invisible to Accessibility) against a baseline of the
  last healthy check; the message is Russian and names the button. Every 0.6
  tool adds it to a timeout.
- Motion by localized property names (RU/EN), position in pixels. Keyframes:
  `t` from the clip's start, converted to media time (inPoint + t), because
  Premiere stores keys in media time and `getValueAtTime` hides the mistake
  (a key "at 0" on a clip with inPoint 9.98 s never played; frame export
  caught it). Hold = interpolation type 4 (5 is Bezier and slid between
  shots - also caught on frame export during acceptance).
- `pr_build_sequences` / `pk.js build --spec`: import, create, Motion,
  keyframes, markers, open tabs, save, from one JSON spec.
- `pr_status` now reports `waitingForClick`.
- Tests: `test/seq.test.js` (builders run against a fake Premiere DOM),
  `test/mediagate.test.js` (real VP9/H.264 files), `test/dialog.test.js`,
  `test/ops.test.js` (fake executor: build stops at the first failure,
  markers chunked, VP9 refused before Premiere), `test/pk.test.js`. 67 pass.

### Checked live (Premiere 26.0.2, RU UI, project "podcast.prproj")

Every command on the open project without a dialog; acceptance:
`pr_build_sequences` rebuilt PODCAST 01-10 (1080x1920, 29.97, Motion,
2-7 hold keyframes each, 25-62 markers each) in 6 s, then each sequence was
read back (timeline, Motion, marker names) and two frames were exported.

## [Unreleased] - 2026-10-24 - AV1 from YouTube comes in as sound only

### Added - `core/rhythm_gate.py`

- Murch's rhythm arithmetic lived in `core.review_loop.analyze_cutlist` and
  ran once in October: nothing called it at delivery. It is now a gate:
  `python3 -m core.rhythm_gate SOURCE --genre trailer|teaser` exits 1 on a
  monotone cut (p90/p10 shot length under 2), on 4+ same-length shots in a row
  (within 2 frames) and on a labelled beat outside its band.
- SOURCE is a bridge cutlist, a Premiere timeline dump (`pr_list_timeline`
  answer saved to a file) or a rendered file (ffmpeg scene detection).
- Thresholds validated on three approved cuts (Grave Stakes teasers v4 and V7,
  the DUALITY trailer: all pass) against a machine draft cut every ~3 s
  (fails). Murch's 2-4x upper bound did not survive that check (V7 49.7x,
  DUALITY 15.7x) and neither did "must accelerate to the end": both are
  reported, not gated. Other genres get the report with exit 0.
- `--brief DIR` prints the genre digest's machine-check section with the
  report. Tests: `python3 -m core.tests.test_rhythm_gate` (20 checks).

### Added - `core/media_gate.py`

- A podcast downloaded with yt-dlp came as AV1 (1920x1080, 65 min).
  Premiere 26.0.2 imported only its audio ("video compression of an unsupported
  type 'av01'"), and ten short sequences were built on it with an empty V1.
  The disk had 2 GB free, then 1.1 GB: a full copy (~9.7 GB) would not fit.
- `check_for_premiere(path, start, end)` reads the streams with ffprobe and
  refuses AV1, VP9 and VP8. It returns the ffmpeg command for an edit copy
  (libx264 CRF 16, one keyframe per second, AAC), the copy's estimated size
  and whether the disk keeps a 5 GB reserve after it. Cut only the needed
  range with `start`/`end`. CLI: `python -m core.media_gate FILE`.
- `core/tests/test_media_gate.py`: 14 checks on AV1, VP9 and H.264 files
  made on the fly, including that the fix command produces an H.264 file.
  Checked on the real podcast source: refused, 9.7 GB estimate, disk short.
- Field rule 34 in `skills/film-editing`.

## [0.5.1] - 2026-10-23 - cuts on the music hits, FCP7 XML out of a cutlist

A 54-second pilot built from 5-second generated clips was rejected on first
listen: "the music enters at second 12, the cut to the volcano after the big
hit is off". Measured on the Suno track: an accent every 5.0 s (2.0, 7.1,
12.0, 17.0 ... 47.1), loudest at 12.1 and 47.2; the cuts sat at 7.0, 9.4 and
14.4, between the accents. Beat tracking does not see this: the accents are
loud hits, not the beat grid.

### Added - `core/hits.py`

- `loudness_curve` (20 ms RMS), `find_hits` (rise >= 12 dB, peak above
  -16 dBFS, de-duplicated at 0.8 s), `loudest_near`, `cuts_vs_hits` with a
  two-frame tolerance at 24 fps and `assert_ok()`. CLI:
  `python -m core.hits track.wav 8.11 13.03 ...` exits 1 when a cut is off.
- Re-cut result on the same material: nine cuts within 0.06 s of the loudest
  moment (the detector reads the finished file, so the mix and the offsets are
  checked together). A clip shorter than the interval between hits is slowed
  (Topaz Apollo 1.6x), not padded with cloned frames.

### Added - `core/xmeml.py`

- `write_xmeml(cutlist, path, audio=..., dissolves=..., overlays=...)`: FCP7
  XML (xmeml v4) that Premiere Pro imports when the panel is not running.
  Everything in frames at the sequence rate; centred cross dissolves; stills
  on V2; music parts on A1 with their offset; cutlist markers kept.
- Tests: `core/tests/test_hits.py` (9), `core/tests/test_xmeml.py` (10).

## [0.5.0] - 2026-10-21 - four pitfalls from one evening in a Russian Premiere

An agent drove Premiere Pro 2026 (Russian UI) through the bridge on
20.10.2026 and hit four pitfalls and one bad export. Each became a function.

### Fixed - `pr_eval_jsx` returned nothing for code that ended in an expression

- The description said "last expression is returned", but the panel runs the
  code as a function body, so only an explicit `return` came back; without
  it the result was empty.
- Now code with a top-level `return` runs as before, and any other code goes
  through `eval`, which returns the last expression (checked in Premiere
  26.0.2). `lib/evalcode.js` tells the two apart with a small scanner that
  skips strings, comments, regexes and nested functions. Works with the
  panel as installed: no reload.
- A trailing `// comment` used to swallow the panel's closing `})()`; fixed
  in both modes.
- `test/evalcode.test.js` runs the panel's own `buildJsx` from
  `cep-extension/js/main.js`, so the test breaks if the panel changes.

### Fixed - several sessions, and the working one had no panel

- Every Claude Code / Codex session starts its own `server.js`. They all
  retried port 9876 every 3 s and the panel stuck to whichever won, often
  an idle session; the one doing the work got "Premiere panel not
  connected". At the time of the fix two servers were running and the
  panel sat on the one started four hours earlier.
- `lib/port.js`: a server binds at start only if the port is free and never
  polls. The server that receives a tool call asks the holder to let go
  (`POST /release` on the same port, custom header so a web page cannot do
  it), binds and waits up to 8 s for the panel to reconnect. A holder in
  the middle of a request answers 409 and keeps the port until it is done.
  Last caller wins.
- A holder that is not a bridge, or a bridge older than 0.5.0, is never
  touched: the error names its pid. Older bridges still running in open
  sessions need those sessions restarted once.
- A server now exits when its client closes stdin, so a closed session
  frees the port at once instead of holding it.
- `test/port.test.js`: two real servers and a fake panel - the caller takes
  the port and gives it back, a busy holder is not cut off (the second
  session waited for the first one's request), an alien holder is left
  alone with its pid named, a closed session frees the port.

### Added - `pr_import_captions`

- `app.project.importFiles([several .srt], suppressUI=true, bin, false)`
  hung Premiere on "Import files..." for good. One file at a time with
  the UI allowed went through, then
  `seq.createCaptionTrack(item, 0, Sequence.CAPTION_FORMAT_SUBTITLE)`.
- The tool does exactly that. Paths are checked on disk before Premiere is
  touched; each file is its own panel call with its own timeout; on a
  timeout or error it stops and reports what was done and which file
  stopped it. A file already in the project is reused, not imported again.

### Added - `pr_list_video_effects`, `pr_add_video_effect`

- `qe.project.getVideoEffectByName("Black & White")` in the Russian UI
  returned an object, `addVideoEffect` took it and added nothing, with no
  error. The localized Russian name worked.
- `lib/effects.js` resolves a name against the running Premiere's
  `getVideoEffectList()`: exact, then case- and yo/ye-insensitive, then an
  English-to-Russian map of 66 effects, then a loose match only when it is
  unique; otherwise it refuses and lists candidates. Every Russian name in
  the map is checked against the real 26.0.2 list (131 effects, kept as a
  test fixture). Some newer effects keep English names in the Russian UI
  (`Gaussian Blur`, `Vignette`); the legacy ones are Russian.
- `pr_add_video_effect` counts the clip's components before and after and
  fails if the count did not grow. The QE item is found by start ticks
  (QE counts gaps as items; ticks match the DOM exactly).
- These tools send their ExtendScript from the server (`lib/jsx.js`), so
  they work with a panel that is already open. Their bodies are tested to
  parse, to be ASCII (Cyrillic goes as `\u` escapes) and ES3.

### Changed - `pr_export_ame` refuses ingest/proxy presets

- `exportAsMediaDirect` with `IngestPresets/Proxy/02_H.264 MP4.epr`
  stretched a 1080x1920 vertical sequence into 1280x720. Proxy presets
  carry their own frame size. `pr_export_ame` refuses them unless
  `allowProxyPreset: true`; docs point to `00 - Match Source - High
  bitrate.epr`. Field rules 30-32 in `skills/film-editing`.

### Checked live (21.10.2026)

- Premiere 26.0.2, Russian UI, on a throwaway copy of a project opened next
  to the director's own (which was not touched). The new `server.js` ran
  end to end; a shim wrapped each call with the panel's own `buildJsx` and
  sent it through the panel's debug port.
- `pr_import_captions` with two `.srt` into a vertical 1080x1920 test
  sequence: both imported, two caption tracks. The saved project shows
  caption tracks 3 -> 5 and caption items 76 -> 79, i.e. exactly the two
  cues of the first file and the one of the second. A second call reused
  the item instead of importing again. No dialog hang.
- The pitfall reproduced: `getVideoEffectByName("Black & White")` gave an
  object, `addVideoEffect` left the clip at 2 components. Then
  `pr_add_video_effect "Black & White"` resolved to the Russian-UI name of Black & White and
  the clip went 2 -> 3 components. "Blur" was refused with five candidates.
- `pr_eval_jsx` without `return` and with a trailing comment returned
  `bridge_test_seq 1920`; `pr_export_ame` refused the proxy preset.
- Found on the way: with two projects open, `app.project` was the copy but
  `app.project.activeSequence` still named the other project's sequence
  until a sequence of the copy was opened. Reproduced on a fresh copy:
  the active sequence was the director's "MIDPOINT C3" from Grave Stakes,
  so a caption track would have landed in his project. Fixed:
  `pr_import_captions` and `pr_add_video_effect` refuse when the active
  sequence is not one of the active project's sequences, and say to open
  the target sequence first. Checked live both ways (passes in a single
  project, refuses on the fresh copy).
- `npm test` in `mcp-server/`: 30 checks. `mcpb/build.sh` now ships `lib/`.

## [0.4.1] - 2026-10-19 - the wrong shot was played backwards

### Fixed - reversed and retimed clips in a `.drt`

- The one clip of 79 that went wrong in 0.4.0's field case was the only
  clip the editor had reversed. He spotted it after reading about the bug:
  his timecode for it ran from the larger number to the smaller.
- Resolve keeps speed in `<MediaTimemapBA>`, and `<In>` of a retimed clip
  counts clip time, not source time. `parse_timemap` decodes the map (a Qt
  QVariantMap with UTF-16 keys), `retime` turns a full reverse into the
  forward source range: clip frame k shows source frame n-1-k. For that clip
  n = 2147, In 191, 72 frames gives 1884..1955 - the editor's own
  17:48:20:17 - 17:48:23:13, to the frame.
- `read_drt` now returns the forward source In plus `kind` ("reverse" or
  "speed"). `audit` lists reversed clips in the report (the grading pull
  carries the forward piece, the editor flips it back) and stops on any
  other speed change until the editor gives the source timecode.
- Found in the same cut: a second reversed clip (an AI shot). It was not
  relinked to a camera original and came through right.
- 10 new checks on the editor's real export, `test_drt_audit` 32 of 32.

## [0.4.0] - 2026-10-18 - hand-off to the colourist

Built on one festival teaser over two days: an editor in Resolve, a
colourist downstream, camera originals in 4K S-Log3, AI shots and a drone.

### Added - `.drt` audit before a grading pull (18.10.2026)

- **`core/drt_audit.py`** - `read_drt` (clips, source In, the editor's
  media-pool marks), `audit` (the `.drt` against what the NLE laid down,
  clip by clip, with editor overrides), `source_frame` (editor TC to
  source frame), `AuditReport.assert_ok()` refuses to render.
  `core/tests/test_drt_audit.py`, 22 checks built on the real case.
- Measured failure behind it: one clip of 79 went to the editor wrong three
  times. Resolve placed it at LeftOffset -1885 (a crowd shot), the `.drt`
  said In 191 (a close-up), the editor's timecode 17:48:20:17 meant source
  frame 1884. Frame count and a contact sheet every 7 s were both clean.
- `<In>` can be `5509|80ffffffffffef3f`: an integer plus a little-endian
  double fraction. Truncating it reports a false one-frame drift.
- Media-pool marks are only the last viewer marks per clip: in this cut 36
  of 57 camera uses fell outside them, so they are context, not a check.

### Added - per-shot colour match baked to LUTs (17.10.2026)

- **`core/shotmatch.py`** - numpy-only sRGB/Lab, `measure`, `match_params`
  (camera shots of one clip share one correction, AI shots only tamed, the
  drone never pushed warmer, titles untouched), three looks, `bake_cube`,
  `check_cube`, `ffmpeg_lut_filter` with escaping tested against real
  ffmpeg. `core/tests/test_shotmatch.py`, 80 checks.
- Measured: camera b -4.4, AI +1.3, drone +11.4. Per-pixel Python over
  8466 frames was about 60x slower than baked 33^3 cubes through
  `lut3d=interp=tetrahedral`; mean cube error about 0.1 code values.

### Field rules added to `skills/film-editing`

- Resolve's H.264 encoder corrupted frames on this job: masters go out as
  ProRes and mp4 is made from them with ffmpeg.
- A shot sent to replace a wrong one is cut by the editor's timecode from
  the original and checked by PSNR against that source frame (56 dB here).

## [0.3.0] - 2026-10-06 - universal NLE core ([#6](https://github.com/koptsev63/premiere-claude-bridge/issues/6), in progress)

The editing brain is now NLE-agnostic. A cut is decided once as a `Cutlist`;
per-NLE adapters render that one cutlist into Premiere, DaVinci Resolve, or
Final Cut. Raw "AI controls Resolve" is already crowded - the differentiator
is the Murch operating system on top, not the driver underneath.

### Added - XML hand-off to a DaVinci Resolve editor (07.10.2026)

Seven teaser timelines (4K originals, Premiere) went to an editor who cuts
in Resolve on proxies. All seven import in Resolve 21 with the duration
equal to the frame and zero clips without media; verified by scripting the
real application, not by reading the XML.

- **`core/xml_handoff.py`** - `remap_paths` (pathurl -> package layout by
  basename, case-insensitive), `fix_stills` (3840-px titles: 1080 twins and
  the three scale cases), `disabled_clips` (what the receiver will drop).
  `core/tests/test_xml_handoff.py`, 11 checks.
- **film-editing hard rules 25-26**: media into the pool first and
  `importSourceClips: False`; open it in Resolve before saying it opens.
- Measured failures on the way: `ImportTimelineFromFile` with source clips
  on returned None on every attempt; titles came out at half size (Scale 50
  on top of Resolve's fit); doubling a clip with Premiere's scale-to-frame
  flag (152) filled two screens; `ru_card1.png` + `ru_card2.png` in one
  `ImportMedia` call became an image sequence.

### Added - ripple variants of a hand-built sequence (06.10.2026)

Six versions of a director's hand-cut 377-s teaser were built in one
evening as *declensions* of his cut: ripple-delete a scene, ripple-insert
a block of new shots, remap his subtitles, keep every other frame. The
pieces that made it repeatable:

- **`core/ripple.py`** - plan compiler. Ops in ORIGINAL seconds of the base
  (`D` delete, `I` insert, `A` audio-only, `R` remove audio items) compile
  to builder order (all deletions first, then inserts in post-deletion
  coordinates, same-anchor inserts reversed so list order = screen order,
  audio placements in FINAL coordinates) plus a time map that remaps an
  SRT of the base. Defects it encodes: an inserted clip that later passed
  through `extract` made the sequence un-exportable ("low-level
  exception", two hours of bisecting); the finale room tone landed 67 s
  early when audio used post-deletion instead of final coordinates; a
  subtitle starting 0.24 s inside a deleted shot vanished whole. 24 tests.
- **`core/jsx/ripple_ops.jsx`** - the ExtendScript executor: clone the
  base, QE `extract` for deletions (API `move()` to the left leaves black
  frames), razor + drop <0.3-s audio slivers + move right + `overwriteClip`
  for inserts, audio-only overwrite, title-still swap with scale copy
  (3840-px PNG in a 1080p sequence = scale 50), caption track from SRT,
  built length asserted against the compiler's expectation (Premiere's
  `sequence.end` does not shrink after `extract`).
- **Hard rules 20-24** in `skills/film-editing/SKILL.md`: caption tracks
  are invisible to the API and do not ripple (hide the base's track before
  cloning; every visible caption track is burned by `exportAsMediaDirect`);
  AAC-in-mp4 music slivers kill the audio renderer (relink to PCM); clips
  imported from another project may carry a Rec.709 override and look
  grey (and the override must be per camera: the same fix on a Rec.709
  drone clip turned it yellow); a music block for inserted shots is cut on
  the song's beat grid with the inserts' own sound removed.

### Added - direct runners, loudness, screen replacement (October 2026)

Tools that were built on jobs after the reel and lived outside the repo.
Ported with their job-specific parts turned into arguments; where the port
found a defect in the original, the defect is named below instead of being
carried over.

- **`mcp-server/pk.js`** - the direct path into Premiere. The MCP server owns
  one WebSocket port and the panel connects to whichever instance won the
  race for it, so with several Claude sessions open most of them see `panel
  not connected`. `pk.js` goes around: Chrome DevTools Protocol to the
  panel's CEF debug port (8088, from `cep-extension/.debug`), one
  `Runtime.evaluate` wrapping `evalScript` in a promise. `info`, `eval`,
  `eval -`, `file`, `targets`. No new dependency: Node 22+ uses the built-in
  WebSocket, older Node falls back to the `ws` already installed. Tested
  against a fake debug endpoint (target selection, the wrapper, exit codes,
  the closed-port message); **not** exercised against a live Premiere in
  this change. 18 tests.
- **`core/adapters/resolve_run.py`** - Resolve from a shell. `dump` (+
  `gaps()` for one-frame holes), `still` and `grab` for composited timeline
  frames as PNG, `exec` to run a script with `resolve`, `pm`, `project`,
  `timeline`, `mp`, `fps` preloaded. One behaviour change from the private
  tool: `grab` used to call `DeleteAllRenderJobs()` before and after, which
  wiped whatever the editor had queued. It now starts and deletes only the
  jobs it added. Stub-tested; not run against a live Resolve here. 36 tests.
- **`core/loudness.py`** - level the shots, then normalise. Gated RMS per
  shot pulled to the median (clamp ±9 dB), optional 12 ms declick at the
  joins, one static gain to the target and a 4x-oversampled limiter at the
  true-peak ceiling; picture is stream-copied. Gate: integrated within ±1 LU,
  true peak under the ceiling, spread between shots ≤ 2 dB. Two things
  changed on the way in. The original eased every shot back to unity gain at
  its edges, which keeps the jump audible exactly on the cut - on a synthetic
  three-take join 19 dB apart it left 3.1 dB of spread where the ±9 dB clamp
  accounts for 0.7; the gain now changes at the join and holds. And `alimiter` delays the signal by its look-ahead unless told
  to compensate: the first port landed the declick dip 5 ms late and the
  test caught it, hence `latency=1`. 48 tests.
- **`core/screen_comp.py`** - screen replacement. A clip composited into a
  screen in a handheld plate: ECC affine camera track against frame 0 with
  the screen masked out, content warped into a quad and/or a mask (the
  original was axis-aligned only), optional glass/CRT look (bulge, black
  lift, rim, kept reflections, glow, scanlines), all I/O through ffmpeg pipes
  with the YCbCr matrix and range stated both ways. The gate compares the
  written file with the plate: outside the screen it must come back the same
  (mean abs error ≤ 2.5 levels, channel shift ≤ 1), inside it must have
  changed. The gate earned its place on the first run: on current ffmpeg the
  `-color_primaries` / `-color_trc` output options are ignored for frames
  that arrive as raw RGB, so the file shipped tagged `bt709 / unset / unset`.
  Fixed with `setparams` in the filter chain. Thresholds are engineering
  defaults verified on synthetic footage, not field-calibrated. 69 tests.
- **`core/qc.py` → `qc_delivery()`** - the hard-fail half of the private
  acceptance script that `qc.py` did not have: the file decodes end to end
  with nothing on the error channel, has the promised size and frame rate,
  and carries an audio stream. 6 tests.

Not ported, on purpose: the job-passport preflight and the 3x3 proof sheet
(both are a schema for one kind of job; the generic remainder is `gaps()`
above, and thumbnail sheets are what hard rules 4 and 11 warn against); the
Resolve conform / b-roll / centring / master scripts built on that same
passport (run your own through `resolve_run exec`); the subject matte,
spot-removal and head-centring scripts (tied to one matting model and one
framing convention); the private colour check and ΔE scripts (already here
as `core.colorgate`); and the S-Log3 grading scripts (white-balance gains
and look tables are hard-coded per job - a general version needs a
neutral-patch input and a gate of its own first).

### Added - colour gate + human-in-the-loop round trip (August 2026)

Both modules come out of one production job: a vertical announcement reel,
cut in Premiere, conformed and graded in Resolve, delivered as sequences in
the director's own project. Everything here is calibrated on what he
rejected, not on what the literature suggests.

- **`core/colorgate.py`** - a grade now has to pass two gates. *Upper:*
  clipping (% luma > 250), oversaturation (% S > .85 at V > .5), skin Cr and
  skin saturation, each against the ungraded base with both a relative
  headroom and an absolute cap. *Lower:* mean CIE ΔE against the base, so a
  look nobody can see fails as loudly as a burnt one. Reproduces the
  director's own calls on the reel: Kodak 2383 at full strength 5.47%
  clipped and Fuji 3513 5.67% over a 1.59% base (ceiling 2.79%) - both
  rejected; the timid grade he "did not notice at all" measured ΔE 3.23 -
  rejected; the three looks he approved measured 5.57, 5.70 and 10.18 -
  passed. Hence the ΔE floor sits at 5.0, not at the textbook 2.5 (that
  threshold is for flat patches, and 3.23 was invisible on a moving
  picture). ffmpeg-only, numpy is an optional accelerator. 32 tests.
- **`core/prproj.py`** - the loop closes. A saved `.prproj` (gzipped XML) is
  parsed back into sequences, caption cues and picture cuts, so renders
  conform to the human's cut instead of the machine's original plan.
  Verified against the reel: 29 raw caption items → the 23 lines actually on
  screen, 16 of them retyped by the director, all matching the approved
  version exactly. Two traps are handled explicitly: a cue with no text
  block is *untouched*, not empty (Premiere keeps that text in the linked
  caption file), and a razor half is only a razor half when it starts on a
  picture cut - the naive "textless cue after an edited one" rule ate three
  whole lines before the cut list was brought in. Sidecar text resolves by
  order, never by overlap: transcript time and cut time are different
  clocks, and overlap slid every line one cue out of place. 32 tests.

### Fixed

- **`core/adapters/resolve.py` - one frame lost per clip.** `AppendToTimeline`
  treats `endFrame` as **exclusive**; the adapter passed `start + duration -
  1`, so every clip came up a frame short. Measured on the reel: 13 clips
  rendered 64.767s instead of 65.200s at 30fps - exactly 13 frames - and
  subtitles built for the true timeline drifted 0.43s by the end. The error
  scales with clip count, which is why it hides on short tests. Now covered
  by a stubbed-media-pool unit test.
- **`core/tests/test_denoise.py`** imported `pytest` without using it, so
  `python -m core.tests` died on a clean checkout - the aggregate runner is
  meant to have no pytest dependency. Suite now runs stdlib-only: 497 green.

### Added - OpenReel-inspired audio & edit-intelligence (June 2026)

Five self-contained modules. Algorithms (not code) ported from the MIT browser
editor OpenReel Video, each mapped to a real pain hit on the Grandfather (Ded) / Grave Stakes
footage. All run on the ffmpeg already required (zero new pip deps); numpy is an
optional accelerator only.

- **`core/ducking.py`** - music auto-lowers under speech. Speech intervals come
  from our Whisper word timestamps (more precise than OpenReel's RMS guess) or
  from `core.silence`; an S-curve attack/release envelope drives a music gain
  that dips during dialog. Verified: -7.9 dB dip at reduction 0.6 (theory -8.0
  dB). Wired into `core.render.render_with_ducked_music()`, replacing the
  hand-balanced Grave Stakes mix. 20 tests.
- **`core/denoise.py`** - 3-stage cleanup (rumble high-pass, afftdn broadband,
  optional hum notch, level normalize) before speech-to-text, so Whisper
  mis-hears fewer words. ~15 dB suppression on pure noise. Wired into the
  Whisper path via `whisper.py --denoise`. 12 tests.
- **`core/asr_verify.py`** - the transcript second pass we wanted: flags low
  confidence, repetition loops, truncated tokens (the "Sko"->"skot" class),
  impossible timing, mixed Cyrillic/Latin garble; `apply_corrections()` fixes
  them. Wired into `subtitles.write_timeline_srt/ass(verify=, corrections=)`.
  66 tests.
- **`core/highlights.py`** - auto-pick best moments (energy + speech density,
  snapped to scene cuts) into a render-ready `Cutlist`, for auto short versions.
  Picks loud over quiet, verified. 16 tests.
- **`core/beats.py`** - beat/BPM detection (RMS flux, adaptive threshold, BPM
  voting) + `snap_cutlist_to_beats()` to cut a montage in time to music.
  Recovers 120 BPM on a click track. 28 tests.
- **`core/render.py`** - banding lesson baked in: always libx264 (never a
  hardware/VideoToolbox encoder, which banded the flat-black Grave Stakes title
  cards); optional `pix_fmt="yuv420p10le"` for gradient-heavy masters.

### Added - automated editing pipeline

End-to-end generation, dogfooded to produce **v5** on the Grave Stakes
footage (two contrasting Murch-clean teasers, see
`examples/grave-stakes-teaser/benchmark/`):

- **`skills/film-editing/tools/shake_detect.py`** - OpenCV phase-correlation
  camera-shake metric (no libvidstab). Honest calibration:
  `flag_stabilization_relative()` flags only outliers (median + k·MAD),
  never blanket - handheld doc energy is intentional. Wired into
  `analyze_clips.py`.
- **`core/cleanup.py`** - per-clip technical corrections from the analysis
  report: horizon leveling (always when flagged) + outlier-only
  stabilization. `ResolveAdapter.apply_corrections()` undoes tilt live via
  the scripting API; deshake stays in the ffmpeg path (Resolve's
  stabilizer isn't cleanly scriptable). 11 tests.
- **`core/value.py`** - the "meat" model: composite value
  (audio-peak + motion − conditional shake penalty) + an explicit
  human/LLM `meat_tag` override; `ValuePool` protects the strong material
  and reserves anchors for the emotional-center beats. 15 tests.
- **`core/variants.py`** - two contrasting strategies (DRIVE vs BREATH),
  both `is_clean` by construction; length-aware assignment (a clip too
  short for its beat is skipped *with a note* - physics > value >
  protection). 19 tests.
- **`core/probe.py`** - capability probe + `select_adapter()`;
  live-verified. **`core/conform.py`** - clip relink to real media.
- Full suite: **168 passed / 0 failed / 1 skipped**.

### Added - discovery + finishing (after assessing MIT peers video-use / claude-code-video-toolkit; ideas only)

- **`core/library.py`** - smart media library: tag + search footage by
  speech/tags/name, `find_lines()` a character's dialogue, `to_cutlist()`
  pulls matches into a new sequence. NO face recognition (by what's said).
- **`core/subtitles.py`** - transcript → SRT (deliverable) + styled ASS
  karaoke (2-word chunks, MarginV-90 safe-zone; approach credited to
  browser-use/video-use, MIT). `skills/watch` whisper now emits
  `--word_timestamps` so karaoke has real word times.
- **`core/overlays.py`** - lower-thirds / title / brand via ffmpeg
  drawtext; `from_markers()` auto-titles from the cutlist's beats.

### Audit (full static + dynamic pass)

pyflakes clean; removed dead code + the leftover `deshake` drift in
`cleanup.vf_chain` (stabilization is Resolve-side only). Secret scan of
tree + git history clean (no leaked keys/tokens in this public repo).
E2E verified through the committed core modules on real footage
(12/12 pipeline steps). Suite: **258 passed / 0 failed / 1 skipped**.

### Added - `core/`

- **`core/cutlist.py`** - the cutlist intermediate representation. Same JSON
  shape as `examples/grave-stakes-teaser/cutlist_v3.json`, formalized:
  validation (out>in, no overlap, no negatives) and **lossless
  OpenTimelineIO round-trip** (verified in-memory against the real example),
  plus structural reconstruction (gap-honoring) and a CLI
  (`validate`/`to-otio`/`from-otio`/`roundtrip`). `opentimelineio` is an
  *optional* dependency.
- **`core/capabilities.{json,py}`** - per-backend matrix
  (live_control, requires_paid_tier, round_trip_only, markers,
  triggered_export, native_otio, unavailable_features). Facts verified
  May 2026.
- **`core/adapters/`** - one verb set, three drivers:
  - `PremiereAdapter` compiles a cutlist to ExtendScript run via
    `mcp__premiere__pr_eval_jsx` (Premiere has no live API; the bridge is
    the link).
  - `ResolveAdapter` - direct official Python scripting API. Lazy, guarded
    bootstrap; raises `ResolveUnavailable` with an actionable hint instead
    of a cryptic ImportError. **Requires Resolve Studio** (external
    scripting is disabled in the free version). **Verified end-to-end**
    against DaVinci Resolve Studio 21 Public Beta (macOS) on Python
    3.9/3.11/3.13: connect, project info, CreateEmptyTimeline, media
    import, clip placement, markers - frame math exact (14 s → frame 350
    @ 25 fps). Re-runnable by any Studio user via
    `python -m core.adapters.resolve_smoketest`.
  - `FcpxmlAdapter` - native FCPXML 1.10 writer (round-trip; no otio
    file-IO dependency).
  - Shared `apply_cutlist()` orchestration consults the matrix and degrades
    gracefully (round-trip backends get a project file, never live calls).
- **`core/review_loop.py`** - NLE-neutral self-review: deterministic Murch
  arithmetic (`analyze_cutlist`: §VII 2-4× ratio, §X monotony, beat-type
  pacing), `/watch` plan, NLE-free ffmpeg rough assembler, immutable
  validated `CutlistPatch`, `ReviewLoop` history/diff. Taste stays with the
  LLM by design; the harness only does the deterministic parts.
- **`core/tests/`** - dependency-free runner (`python -m core.tests`),
  values pinned to the real example. **93 passed, 0 failed, 1 skipped**
  (the skip is documented below).
- `skills/film-editing/SKILL.md` §XVI documents the core + the review loop
  so the editing brain uses it.

### Known constraints (Python interpreter)

- `.otio` **file** I/O needs Python 3.12 or 3.13. opentimelineio's JSON
  layer raises `bad any cast` on CPython 3.14 (upstream otio C++ binding
  issue - it cannot parse even its own builtin manifest). In-memory
  `to_otio`/`from_otio` work on any Python with otio; the file helpers
  raise a clear `OtioUnavailable` and the suite *skips* (does not fail)
  the file round-trip there while still hard-asserting the in-memory one.
- The **Resolve adapter** needs Python ~3.9-3.13 for a live `connect()`:
  Resolve's `fusionscript` does not bind CPython 3.14 (the repo's analysis
  venv). The adapter imports cleanly on 3.14; only attaching needs a
  compatible interpreter and fails with a clear `ResolveUnavailable`.

## [0.2.0] - 2026-05-15

### Added - `skills/watch/` (vendored from [bradautomates/claude-video](https://github.com/bradautomates/claude-video) + extended)

Closes the "stop-frames only" honest limitation called out in v0.1. Lets Claude actually watch a clip:

- `yt-dlp` download (URL or local path)
- `ffmpeg` frame extraction (~30-100 frames auto-scaled to clip duration, 2 fps cap)
- Timestamped transcript via three Whisper backends with auto-fallback:
  1. **`local` (openai-whisper CLI)** - our extension on top of upstream. **No API key, runs offline, free.** Default model `medium`, override via `WATCH_LOCAL_WHISPER_MODEL=small|large-v3`. Tested on Hungarian field-recorded interview from Grave Stakes - produces real transcript where the v0.1 `tiny` model returned garbage.
  2. **Groq `whisper-large-v3`** (cloud, fastest, ~$0.0002/min)
  3. **OpenAI `whisper-1`** (cloud, slowest, ~$0.006/min)
- Section-focused mode via `--start`/`--end` flags
- New `--language` flag passed through to local backend (ISO-639-1 or English name; auto-detection is unreliable on noisy field audio)
- Frames + transcript handed back as multimodal input - Claude `Read`s each frame path

Full attribution preserved in `skills/watch/LICENSE`, `skills/watch/.claude-plugin/plugin.json`, and a new `skills/watch/ATTRIBUTION.md`. The `watch` skill is MIT-licensed and is **not** a fork - clean vendor copy. Upgrade path documented in ATTRIBUTION.

### Changed - `skills/film-editing/SKILL.md`

- New §XIV "Real video perception via the bundled `/watch` skill" - wires the new skill into the editing operating system with concrete recipes (decisive moment finding, interview transcription with proper Whisper backend, reference-trailer study)
- Updated cost-discipline note: use `analyze_clips.py` first to rank, `/watch` only the top 10-15 candidates

### Changed - root `README.md`

- New "Skills" section now lists both `film-editing/` and `watch/`
- Honest-limitations section softened: with `/watch` bundled, "Claude cannot watch clips" is no longer true. Remaining limits are sub-frame timing, micro-expression nuance, dramaturgy invention.

### Changed - `skills/film-editing/tools/`

- `horizon_detect.py` v2 - sky-ground segmentation (HSV mask + RANSAC line fit) replaces naive Hough-line averaging; falls back to length-weighted Hough when no sky visible. Validated on Grave Stakes 12-clip teaser cutlist.

### New examples

- `examples/grave-stakes-teaser/build-scripts/build_v4_final.py` - first turnkey final render (intro + outro + Kevin MacLeod music, 72s)
- `examples/grave-stakes-teaser/build-scripts/build_v5_brides_cigar.py` - v5 with Suno-generated Balkan brass track replacing the cliched MacLeod default

### Roadmap moved to v0.3

- OCR per clip via tesseract
- Face count + sentiment via mediapipe
- Optical-flow direction analysis for match-cut suggestions
- Auto silent-trim per clip
- Multicam audio-waveform sync
- Skill packs: trailer-bridge, reel-bridge, podcast-cut-bridge, interview-bridge

---

## [0.1.0] - 2026-05-04

### Initial release

Three-component bridge giving Claude programmatic control of Adobe Premiere Pro.

**Components:**
- `mcp-server/` - Node MCP server with 10 tools (status, project info, sequence info, timeline list, selected clips, playhead control, marker, AME export, eval-jsx escape hatch)
- `cep-extension/` - Adobe CEP panel running ExtendScript via CSInterface; live WS to MCP server on port 9876
- `skills/film-editing/` - Walter Murch's *In the Blink of an Eye* encoded as decision rules (Rule of Six, Blink theory, eye trace, decisive moment, Russian↔English terminology) + `tools/analyze_clips.py` clip-analysis pipeline

**Features:**
- Multi-instance-safe WS server: retries on EADDRINUSE every 3s
- Self-healing socket lookup via `wss.clients[0]` adoption
- ExtendScript JSON polyfill (Adobe never shipped JSON in their ES3 engine)
- Per-clip motion score, audio peak detection, 6-frame "motion strip" generation, HTML contact sheet
- Optional Whisper speech-to-text integration for dialogue clips

**Case study (`examples/grave-stakes-teaser/`):**
- 108 raw .MTS clips (4.4 GB) → fully logged in 12 minutes
- Three teaser sequences built (v1 rule-based, v2 Murch-aligned, v3 data-driven)
- Final 61-sec teaser with 12 cuts and 8 emotional-beat markers
- Reproducible: `report.json` + `cutlist` shipped

### Bugs fixed during Grave Stakes case study

These were all real failures discovered while building the first teaser end-to-end. The patches are in v0.1:

| Bug | Symptom | Fix |
|---|---|---|
| Multiple Claude sessions race to bind port 9876; only one wins, rest silently broken | `pr_status` returns `connected: false` even when panel shows green | `startWsServer()` retries on EADDRINUSE every 3s in `mcp-server/server.js` |
| Cached `panelSocket` goes stale after CEP panel reload | Same `connected: false`, manual Reconnect doesn't help | `getActiveSocket()` falls back to scanning `wss.clients` for any open WebSocket |
| ExtendScript ES3 has no native `JSON` object | All typed tools (`pr_get_project_info` etc.) error with `JSON is undefined`, only `pr_eval_jsx` partially works | Minimal JSON polyfill prepended to `host.jsx` |
| `pr_eval_jsx` description claims "last expression returned" but wrapper IIFE has no return | User-supplied expressions return empty string | Documented requirement: explicit `return` needed |

### Limitations (honest)

The bridge does not give Claude:
- Real-time motion perception (frames are stop-extracted, not played)
- Sub-frame timing intuition (Murch-level "8 frames late" is impossible)
- Take-by-take micro-expression evaluation
- Dramaturgy from raw footage (structure must be specified)

Position the tool as: senior assistant editor + automation, not director's editor.

## [Unreleased / Roadmap]

- OCR per clip via tesseract (T-shirt logos, on-screen signage)
- Face count + sentiment via mediapipe
- Optical-flow direction analysis for match-cut suggestions
- Auto silent-trim per clip
- Multicam audio-waveform sync
- Pro tier: Whisper auto-language detection + medium-model
- Skill packs: trailer-bridge, reel-bridge, podcast-cut-bridge, interview-bridge
