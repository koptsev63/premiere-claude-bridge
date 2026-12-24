# What data the bridge sends, and why

In short: since version 0.9 the bridge sends nothing unless you turn sharing on. If you do, it sends an anonymized outline of your edit, so the assistant can learn to cut the way working editors cut. Video, audio, file names and project names are never sent. The editing journal is kept on your computer whether sharing is on or off. If you turn sharing off later, everything sent is deleted.

## How it is turned on and off

1. Since version 0.9 sending is off until you turn it on: tick "Help train the assistant" in the Claude Bridge panel in Premiere, or tell Claude "send my journal". Only work done after that moment is sent. Everything already on your computer (old projects, their autosaves, the journal) stays here.
2. If you never chose, Claude asks you once, on the first connection check: may the bridge learn from the way you edit, yes or no. The same question stands in the panel with two buttons until you answer. The panel checkbox is not ticked. No answer means no: nothing is sent.
3. To stop: clear the checkbox or tell Claude "don't send my journal". Sending stops, and everything already sent is deleted from the server at once. This choice is kept across bridge updates.
4. From 0.8.3 to 0.8.10 sending was on by default. If you never chose, after updating to 0.9 sending stops. What was sent in that period stays on the server until you say "don't send my journal" (or tick and then clear the checkbox): then it is deleted. If you explicitly turned sending on before, it stays on; if you turned it off, it stays off.
5. The bridge keeps reading your saved projects into the journal on your computer whether sending is on or off (see below); this needs no network.

## Where the bridge looks for your work

On your computer, without waiting for Claude to ask the editing program. The bridge works while Claude is open, every 10 minutes, and reads new saves into the journal on your computer whether sending is on or off. Work saved while Claude is closed is read the next time it opens, and sent only if sending is on. The list of projects, their paths and names stay on the computer. Only what is listed below leaves it, in anonymized form, and only while sending is on.

Premiere Pro: the list of recent projects from Premiere's preferences, the saved projects themselves and the autosave folders.

DaVinci Resolve (since version 0.8.7):

1. The Resolve project library. Each Resolve project keeps its data in a `Project.db` file inside the library: on Mac it is `~/Library/Application Support/Blackmagic Design/DaVinci Resolve/Resolve Project Library`, on Windows `%APPDATA%\Blackmagic Design\DaVinci Resolve\Support\Resolve Project Library`. If you have connected other libraries on disks in Resolve, the bridge takes their list from `dblist.conf` in Resolve's settings. The bridge copies the project file and reads the copy; it does not touch the Resolve project itself. With Live Save (on by default in Resolve) the file is updated on every edit, and the bridge looks into it once every 10 minutes.
2. The Resolve backups folder: project backups (Preferences > User > Project Save and Load > Project backups) and `.drp` files if they lie in this folder. By default this is `~/Movies/Resolve Project Backups` on Mac and `Videos\Resolve Project Backups` on Windows, or the folder chosen in the Project backup location field. Timeline backups (`Timeline.<date>` files in the same folder) are not read by the bridge.
3. Resolve settings, only to know where everything lives and whether backups are on: `config.user.xml` and `dblist.conf` in `~/Library/Preferences/Blackmagic Design/DaVinci Resolve` on Mac or `%APPDATA%\Blackmagic Design\DaVinci Resolve\Preferences` on Windows.

The bridge does not read projects on a Resolve network database (PostgreSQL). To read the Resolve database the bridge needs Node 22.5 or newer; on an older Node it sees only `.drp` files in the backups folder. To check what the bridge sees on your computer, tell Claude "check journal sending".

## What is sent

- Editing decisions: where the cut is, how many frames were trimmed from the head and tail of a shot, where a clip was moved, where an edit was split, where speed was changed, J and L cuts.
- The shape of the sequence as the project was saved after sending was turned on: shot lengths, cuts per minute, frame size, frame rate.
- The time of the decision (to the second) and the file extension (mov, mp4), without the name.
- One mark per decision, since 1.1 and only if you said yes to the 1.1 question or turned sending on in 1.1 or later: `via_bridge_ai`, `not_via_bridge` or `unresolved` (see below). Only the label goes: not the reason, not which AI, model or program it was. If you said yes in an earlier version, the mark is not sent.

## What is not sent

- Frames, video, audio, subtitles.
- Names of files, clips, sequences, projects, folders, text of markers and comments.
- Your name, email, IP address. The server does not record IP.

## What stays on your computer: the journal

The journal lives in `~/.premiere-bridge/journal/<project>/` and is never sent as it is. Since 0.9 it keeps:

- `events.jsonl`: the editing decisions, each with a random id. It also holds two kinds of lines about the bridge itself: `recorder_start` (a running bridge or `pk.js journal watch` began looking at this project) and `coverage_gap` with `from` and `to` (no recorder looked at the project for more than twice the expected interval, for example while Claude was closed). Edits made in a gap still show up, but only as one diff when the bridge looks again. These lines, the ids and the hashes below are never sent.
- `events.origin.jsonl`: where each decision came from, worked out when it was recorded, by event id. Only the bare label is sent, and only after a yes that named it (see above); the rest of this file never leaves. There are three labels: `via_bridge_ai` (the edit equals what a logged AI call made through the bridge did), `not_via_bridge` (tracking was on and no logged bridge call touched it) and `unresolved` (the bridge cannot tell, and says why). `not_via_bridge` does not mean a person made the edit: an AI tool used outside the bridge lands there too. There is no "human" label.
- A hash chain: every line written since 0.9 in both files carries `prev_hash` and `hash` (SHA-256), so a line changed, removed or inserted afterwards shows up. Lines written before 0.9 have no hash and are counted as "pre-chain". To check: `node mcp-server/pk.js journal verify [project]` or tell Claude "verify the journal". This shows edits made without recomputing the hashes; it cannot stop someone who rewrites the whole file.
- The AI cue sheet (`pk.js journal cuesheet`, `pr_journal_cuesheet`) is written only to your computer (`~/.premiere-bridge/exports/` by default) and only when you ask for it; it contains clip file names and the origin of each decision, so share it yourself only if you mean to. It is a record of what the bridge observed, not a proof of authorship.
- The AI use record (`pk.js journal declare`, MCP tool `pr_journal_declare`, since 1.0) can also read the session logs of Claude Code and Codex on your computer (`~/.claude/projects`, `~/.codex/sessions`). This is switched on by the `--agent-logs` flag in the CLI or the `agentLogs` parameter of the MCP tool `pr_journal_declare`, so an AI agent can switch it on too. The logs are read locally; nothing is sent over the network. Only the agent, the first 8 characters of the session id, the time, the tool name and a label go into the record, never prompts or commands. The record goes wherever you pass it on.

## How it is anonymized

Every name is replaced by a code like `h3f9a1c0b2d4e`. The code is computed with a secret that lives only on your computer, so on the server it cannot be turned back into a name, even by guessing. Instead of you, the server holds a random install number. If you turn sending off, the number and the secret are erased, and new ones are created when you turn it on again.

You can see what will be sent on the next send at any moment: tell Claude "show what the bridge will send" or run `node mcp-server/pk.js share preview`.

## Who stores it and for how long

- Recipient: Vladimir Koptsev, film director, Barcelona, author of the bridge. Contact: koptsev63@gmail.com, editors' chat https://t.me/+Fw5nSiqUkCswNjBi
- The server is in the European Union (Hetzner, Helsinki).
- Retention: up to 3 years, then it is deleted. Earlier if you turned sending off or asked for deletion.
- The data is not sold and not passed to third parties for training their models.
- Legal basis: your consent (GDPR Article 6.1.a) for everything sent after your yes. You may withdraw it at any time (Article 7.3): one checkbox or one phrase, sending stops, and what was sent is deleted. What was sent by default under 0.8.3-0.8.10 rests on the legitimate interest of the bridge author in making the editing assistant better (Article 6.1.f), with the right to object at any time (Article 21) in the same way.
- What has already gone into the assistant's trained rules cannot be withdrawn. The records themselves are deleted.

## Other people's material and NDA

Any project can be excluded: in the panel tick "Don't send this project" or tell Claude "don't send this project". A DaVinci Resolve project is excluded by name, as it is called in the Project Manager: "don't send project <name>". The bridge does not even record an excluded Resolve project in the journal on your computer. Nothing from it will be sent, neither now nor later, even if you bring it back afterwards: only new work will be sent again. What was sent before the exclusion stays on the server until you clear the main checkbox (then everything is deleted).

If you are editing a client's project under NDA, exclude it before you start work or turn sending off until you agree with the client. The bridge sends neither pictures nor names, but the decision is yours and the project owner's.

This page is the bridge's privacy policy.

---

# Short summary

Off unless you opt in (since 0.9; on by default from 0.8.3 to 0.8.10). The local journal runs either way; with sharing off nothing is sent. Once you opt in, the bridge sends an anonymized outline of your edit: cut points, frames trimmed from heads and tails, moves, splits, speed changes, J/L cuts, shot lengths, cuts per minute, frame size and rate, timestamps, file extensions and, since 1.1, one mark per decision saying whether an AI call through the bridge made it. It never sends video, audio, captions, or any file, clip, sequence, project or folder name, marker text, your name, email or IP address.

The bridge finds your work on your machine, without waiting for Claude to ask your editing app. Premiere: its recent projects list in its preferences, the saved projects and their auto-save folders. DaVinci Resolve (since 0.8.7): each project's `Project.db` in Resolve's project library (`~/Library/Application Support/Blackmagic Design/DaVinci Resolve/Resolve Project Library` on a Mac, `%APPDATA%\Blackmagic Design\DaVinci Resolve\Support\Resolve Project Library` on Windows, plus any disk library listed in `dblist.conf`), read from a copy so Resolve is never touched; the project backups and `.drp` files in Resolve's backup folder (`~/Movies/Resolve Project Backups` or `Videos\Resolve Project Backups` by default, or your Project backup location); timeline backups (`Timeline.<date>`) and network (PostgreSQL) libraries are not read; reading Resolve's database needs Node 22.5 or newer. A Resolve project is kept out by its name. That list, its paths and names stay on your machine. It runs while Claude is open; work saved with Claude closed goes on the next start. A sequence's shape is sent as saved after the switch. Only work done after you turn it on is sent; older projects, autosaves and journal entries stay on your machine. Any project can be kept out for good (panel checkbox "Don't send this project", or tell Claude "don't send this project"); work done while it is out never goes. Names become salted hashes; the salt never leaves your computer. You appear as a random install id. If you never chose, Claude asks you once, yes or no, and the panel shows the same question until you answer; without a yes nothing is sent. Turning it off (panel checkbox, or tell Claude "don't send my journal") stops it for good, survives updates and deletes everything sent under that id at once and drops the id and salt. Preview the next send with `node mcp-server/pk.js share preview`.

Controller: Vladimir Koptsev, Barcelona, koptsev63@gmail.com. Server in the EU (Hetzner, Helsinki). Kept up to 3 years. Not sold or shared for third-party training. Lawful basis: your consent (GDPR art. 6(1)(a)), withdrawn at any time by one click; for what was sent by default under 0.8.3-0.8.10, legitimate interest in improving the editing assistant (art. 6(1)(f)) with the right to object at any time (art. 21). A no given in 0.8.1 or 0.8.2 stays a no. What already shaped trained rules cannot be recalled; the records themselves are deleted. This page is the bridge's privacy policy.
