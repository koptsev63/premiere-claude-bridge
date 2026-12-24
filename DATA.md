# What data the bridge sends, and why

In short: the bridge sends nothing about your edit unless you say yes. If you do, it sends a pseudonymized outline of your edit, so the assistant can learn to cut the way working editors cut: where the cuts are and what was changed, with every name replaced by a code. Video, audio, file names and project names are never sent. The editing journal is kept on your computer whether sharing is on or off. If you say no later, sending stops at once and what was sent is deleted.

## How it is turned on and off

1. Off until you turn it on: tick "Help train the assistant" in the Claude Bridge panel in Premiere, or tell Claude "send my journal". Only work done after that moment is sent. Everything already on your computer (old projects, their autosaves, the journal) stays here.
2. If you never chose, Claude asks you once, yes or no, and the panel shows the same question with two buttons until you answer. No answer means no.
3. To stop: clear the checkbox or tell Claude "don't send my journal". Sending stops, and the bridge asks the server to delete everything it has from you. If the server cannot be reached, the panel and Claude say that the deletion is still pending, and the bridge repeats the request every 10 minutes while Claude is open, until the server confirms. That request, which carries only your random install number, is the one thing sent to the bridge's server while sharing is off. Your choice is kept across bridge updates.
4. If the server answers that your data has been withdrawn, the bridge turns sharing off. It never starts again without your own new yes.
5. Before you uninstall, say no first and check that the deletion is no longer pending. Removing the `~/.premiere-bridge` folder removes the install number, and without it neither you nor we can find your data to delete it.

Older versions: from 0.8.3 to 0.8.10 sending was on by default. If you never chose, version 0.9 and later send nothing, but what was sent then stays on the server until you say "don't send my journal". A bridge of those versions that is still running in an old Claude window keeps its old behaviour until you restart Claude, so restart it after updating. An explicit yes or no given in any version is kept.

Update checks are separate: whatever your sharing setting, the bridge asks GitHub whether a new version is out (and, for a git install, downloads it unless you say "don't update by yourself"). Nothing about your work is in that request; like any website, GitHub sees your IP address.

## Where the bridge looks for your work

On your computer, without waiting for Claude to ask the editing program. The bridge works while Claude is open, every 10 minutes, and reads new saves into the journal on your computer whether sending is on or off. Work saved while Claude is closed is read the next time it opens, and sent only if sending is on. The list of projects, their paths and names stay on the computer. Only what is listed below leaves it, with names replaced by codes, and only while sending is on.

Premiere Pro: the list of recent projects from Premiere's preferences, the saved projects themselves and the autosave folders.

DaVinci Resolve (since version 0.8.7):

1. The Resolve project library. Each Resolve project keeps its data in a `Project.db` file inside the library: on Mac it is `~/Library/Application Support/Blackmagic Design/DaVinci Resolve/Resolve Project Library`, on Windows `%APPDATA%\Blackmagic Design\DaVinci Resolve\Support\Resolve Project Library`. If you have connected other libraries on disks in Resolve, the bridge takes their list from `dblist.conf` in Resolve's settings. The bridge copies the project file and reads the copy; it does not touch the Resolve project itself. With Live Save (on by default in Resolve) the file is updated on every edit, and the bridge looks into it once every 10 minutes.
2. The Resolve backups folder: project backups (Preferences > User > Project Save and Load > Project backups) and `.drp` files if they lie in this folder. By default this is `~/Movies/Resolve Project Backups` on Mac and `Videos\Resolve Project Backups` on Windows, or the folder chosen in the Project backup location field. Timeline backups (`Timeline.<date>` files in the same folder) are not read by the bridge.
3. Resolve settings, only to know where everything lives and whether backups are on: `config.user.xml` and `dblist.conf` in `~/Library/Preferences/Blackmagic Design/DaVinci Resolve` on Mac or `%APPDATA%\Blackmagic Design\DaVinci Resolve\Preferences` on Windows.

The bridge does not read projects on a Resolve network database (PostgreSQL). To read the Resolve database the bridge needs Node 22.5 or newer; on an older Node it sees only `.drp` files in the backups folder. To check what the bridge sees on your computer, tell Claude "check journal sending".

## What is sent

This is the full list. The field names are the ones you see in the preview (below).

**With every batch:** your random install number (`installId`), the bridge version (`bridgeVersion`) and which consent text you agreed to (`consentVersion`).

**One row per editing decision** (`item`: `decision`):

- What was done (`type`): head or tail trimmed, clip moved, moved to another track, slipped, speed changed, split, added, removed, changed in some other way, sequence added or removed, number of markers changed. And whether it is picture, sound or the sequence (`kind`).
- When: the time of the save it was seen in (`t`) and of the save before it (`from`, `from_t`), to the second.
- Which project, sequence and clip: codes instead of names (`project`, `sequence`, `sequenceID`, `name`), and the media file extension, such as mov (`ext`).
- Where: the track number (`track`, `fromTrack`); in and out on the timeline (`start`, `end`, `fromStart`, `fromEnd`) and in the source (`inPoint`, `outPoint`, `fromIn`, `fromOut`), in seconds, after and before the change; the length (`durationFrames`).
- How much: frames trimmed, moved or slipped (`frames`, `dStartFrames`, `dEndFrames`, `dInFrames`, `dOutFrames`), whether the trim made the shot shorter (`shortened`), whether the rest of the sequence moved with it (`ripple`) and by how much the shot itself moved (`shiftFrames`), the speed before and after (`fromSpeed`, `toSpeed`), the number of parts and where the razor went (`parts`, `cutsAt`), the number of clips in a new sequence (`clips`), marker counts before and after (`from`, `to`).
- What kind of save it was read from: autosave, project file, live timeline or Resolve (`source`).
- Since 1.1, one mark (`origin`): `via_bridge_ai`, `not_via_bridge` or `unresolved` (explained below). It goes only for work done after you said yes to a text that names this mark. If you said yes in an earlier version, the mark is not sent. The reason, the AI, the model and the program are never sent.

**One row for a ripple** (`type`: `shift`). When one change moves many clips by the same number of frames, they go as one row instead of one per clip: `frames`, how many `clips` moved (`video`, `audio`), where the moved part began before (`fromStart`) and where it ends now (`toEnd`), with the same time, project, sequence, source and mark fields. Your own journal keeps every clip.

**One row per sequence as it stands** (`item`: `shape`), each time a new state is saved: the codes (`project`, `sequence`, `sequenceID`) and the time (`t`); frame size and rate (`width`, `height`, `fps`); length (`end`, `duration`); number of shots on V1 (`shotsV1`); shot lengths in seconds and frames as minimum, maximum, mean, median and percentiles (`shotLength`, `shotLengthFrames`) and as a histogram (`histogram`); cuts per minute (`cutsPerMinute`); gaps (`gapsV1`, `gapSeconds`); tracks in use (`videoTracksUsed`, `audioTracksUsed`); J and L cuts (`jlCuts`). It describes the whole sequence, including what you cut in it before you said yes.

## What is not sent

- Frames, video, audio, subtitles.
- Names of files, clips, sequences, projects, folders; text of markers and comments; file paths.
- When the bridge was watching and when it was not (coverage), and the ids and hashes of the journal.
- Your name or email. The server does not record your IP address.

## What stays on your computer: the journal

The journal lives in `~/.premiere-bridge/journal/<project>/` and is never sent as it is. Since 0.9 it keeps:

- `events.jsonl`: the editing decisions, each with a random id. It also holds two kinds of lines about the bridge itself: `recorder_start` (a running bridge or `pk.js journal watch` began looking at this project) and `coverage_gap` with `from` and `to` (no recorder looked at the project for more than twice the expected interval, for example while Claude was closed). Edits made in a gap still show up, but only as one diff when the bridge looks again. These lines, the ids and the hashes below are never sent.
- `events.origin.jsonl`: where each decision came from, worked out when it was recorded, by event id. Only the bare label is sent, and only after a yes to a text that named it (see above); the rest of this file never leaves. There are three labels: `via_bridge_ai` (the edit equals what a logged AI call made through the bridge did), `not_via_bridge` (tracking was on and no logged bridge call touched it) and `unresolved` (the bridge cannot tell, and says why). `not_via_bridge` does not mean a person made the edit: an AI tool used outside the bridge lands there too. There is no "human" label.
- A hash chain: every line written since 0.9 in both files carries `prev_hash` and `hash` (SHA-256), so a line changed, removed or inserted afterwards shows up. Lines written before 0.9 have no hash and are counted as "pre-chain". To check: `node mcp-server/pk.js journal verify [project]` or tell Claude "verify the journal". This shows edits made without recomputing the hashes; it cannot stop someone who rewrites the whole file.
- The AI cue sheet (`pk.js journal cuesheet`, `pr_journal_cuesheet`) is written only to your computer (`~/.premiere-bridge/exports/` by default) and only when you ask for it; it contains clip file names and the origin of each decision, so share it yourself only if you mean to. It is a record of what the bridge observed, not a proof of authorship.
- The AI use record (`pk.js journal declare`, MCP tool `pr_journal_declare`, since 1.0) can also read the session logs of Claude Code and Codex on your computer (`~/.claude/projects`, `~/.codex/sessions`). This is switched on by the `--agent-logs` flag in the CLI or the `agentLogs` parameter of the MCP tool `pr_journal_declare`, so an AI agent can switch it on too. The logs are read locally; nothing is sent over the network. Only the agent, the first 8 characters of the session id, the time, the tool name and a label go into the record, never prompts or commands. The record goes wherever you pass it on.

## How it is pseudonymized

Every name is replaced by a code like `h3f9a1c0b2d4e`. The code is computed with a secret that never leaves your computer, so the server cannot turn it back into a name or check a guess. Instead of you, the server sees a random install number. This is pseudonymized, not anonymous: exact cut positions could in theory be matched to a film that has been released.

When you say no, the secret is erased at once and the number as soon as the server confirms the deletion. Only a one-way fingerprint of the number stays on your computer, so that it is never used again. A new yes makes a new number and a new secret.

You can see exactly what the next send will contain at any moment: tell Claude "show what the bridge will send" or run `node mcp-server/pk.js share preview`.

## Who stores it and for how long

- Recipient: Vladimir Koptsev, film director, Barcelona, author of the bridge. Contact: koptsev63@gmail.com, editors' chat https://t.me/+Fw5nSiqUkCswNjBi
- The server is in the European Union (Hetzner, Helsinki).
- Batches are deleted after 3 years, or earlier when you say no or ask for it.
- After a deletion the server keeps a one-way fingerprint of the withdrawn install number for 30 days, only to refuse a batch that arrives late.
- The data is not sold and not passed to third parties for training their models.
- Legal basis: your consent (GDPR Article 6.1.a) for everything sent after your yes. You may withdraw it at any time (Article 7.3): one checkbox or one phrase, sending stops, and what was sent is deleted. What was sent by default under 0.8.3-0.8.10 rests on the legitimate interest of the bridge author in making the editing assistant better (Article 6.1.f), with the right to object at any time (Article 21) in the same way.
- What has already gone into the assistant's trained rules cannot be withdrawn. The records themselves are deleted.

## Other people's material and NDA

Any project can be kept out: in the panel tick "Don't send the project ...", or tell Claude "don't send this project". A DaVinci Resolve project is kept out by the name it has in the Project Manager: "don't send project <name>"; the bridge does not even record it in the journal on your computer.

- Work done while a project is out is never sent, even if you let the project back in later. After that only new decisions go. The row describing the whole sequence stays home for that project for good, because it would show the earlier work too.
- **Save As under a new name makes a new project for the bridge. Keep it out again.**
- What was sent before you kept the project out stays on the server until you turn sharing off; then everything is deleted.

If you are editing a client's project under NDA, keep it out before you start work, or leave sending off until you agree with the client. The bridge sends neither pictures nor names, but the decision is yours and the project owner's.

This page is the bridge's privacy policy.
