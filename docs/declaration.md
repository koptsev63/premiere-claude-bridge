# The AI use record for a finished film

`pk.js journal declare` (MCP tool `pr_journal_declare`, version 1.0) builds a record of AI participation in the edit of a film from the saved states of its project. It lists the edit decisions it could reconstruct from save to save and the origin of each one, as far as the logs on this computer allow. It also says what it could not see.

It is a record of what was observed. It is not a certificate and not a proof of authorship, and it makes no statement about human involvement.

## Who it is for

- **Producers** who have to declare AI use: a festival entry form, a fund, a cultural certificate application, an insurer or a distributor.
- **Funds, festivals and insurers** who receive such declarations and want to know what lies behind them.
- **Editors** who want a plain account of what an AI agent did in their project, and what it did not.

The film does not have to be edited with the bridge. The record works retrospectively, from the saved states the editing program already keeps.

## Why this record

Two Spanish rules ask about AI in a film. Neither requires a log. This record is one way to support the declaration.

- **Goya 2027, 41st rules, art. 3.4.3** asks every entered work for an AI declaration with at least the phases, the nature and purpose of use, and the tools. Art. 3.4.4 lets the Academy ask for a description of the workflow, identification of tools, and documentation of the creative process and of the degree of human intervention. Source: https://www.premiosgoya.com/pdfs/bases-de-los-41-premios-goya/
- **Orden CLT/641/2025** (BOE-A-2025-12392): the application for the cultural certificate includes a declaration that the work was not created wholly and exclusively by generative AI ("no ha sido creada íntegra y exclusivamente por inteligencia artificial generativa") and, where generative AI was used, that there was relevant human intervention ("intervención humana relevante"). Source: https://www.boe.es/diario_boe/txt.php?id=BOE-A-2025-12392

Check the wording against the current rules and forms. They can change.

## Running it

```bash
node mcp-server/pk.js journal declare <inputs ...> [--as name] [--out dir] [--agent-logs] [--no-bridge-log] [--no-otio]
node mcp-server/pk.js journal declare --check <declaration.json>
```

Needs Node.js 20 or newer. Reading a Resolve `Project.db` needs Node 22.5 or newer; an older Node sees only `.drp` files. Neither Premiere nor Resolve has to be running.

Inputs, any mix of:

- a Premiere **Auto-Save folder** (the project's folder or the whole `Adobe Premiere Pro Auto-Save` folder);
- one or more **`.prproj`** files;
- a Resolve **`Project.db`** or a project folder from the Resolve project library (read from a copy; the project is not touched);
- Resolve **project backups** and **`.drp`** exports;
- the **name of a project** the bridge already journals (`~/.premiere-bridge/journal/<project>/`).

Options:

| Option | What it does |
|---|---|
| `--as <name>` | Treat all input files as one project with this name. Use it for versioned projects, for example Resolve projects saved as v11, v12 and v17. |
| `--out <dir>` | Output folder. Default `~/.premiere-bridge/exports/declaration-<project>-<date>/`. |
| `--agent-logs` | Also read Claude Code and Codex session logs on this computer. See [Agent logs and privacy](#agent-logs-and-privacy). |
| `--no-bridge-log` | Do not use the bridge's own log of AI calls. |
| `--no-otio` | Do not write OTIO files. |
| `--check <declaration.json>` | Re-check an existing record. See [Integrity check](#integrity-check). |

The MCP tool `pr_journal_declare` takes the same things: `paths`, `project`, `as`, `out`, `agentLogs`, `bridgeLog`, `otio`, `check`.

## What you get

| File | Contents |
|---|---|
| `declaration.md` | The sheet for the producer, sections 1 to 6 below. |
| `declaration.json` | Everything in the sheet, every decision, every source file with its SHA-256, the hashes of the CSV and OTIO files, and the record digest. |
| `decisions.csv` | One row per decision: sequence, record timecode in and out, track, source clip, decision type, origin and reason, tool, fate, times, event id and hash. UTF-8, CRLF. |
| `otio/<sequence>.otio` | Each sequence in its last saved state as OpenTimelineIO, with provenance in metadata. |
| `journal/` | The journal built for this record, hash chained. The editor's own journal is never touched. |

Sections of `declaration.md`:

1. **About this record.** When and how it was built, how many saved states were read and over what period, the sequences, the number of decisions, whether the bridge's logs and other agents' logs were used.
2. **Use of AI in the edit, as recorded.** The columns of Goya 2027 art. 3.4.3: Phase, Nature (observed), Purpose (producer), Tool (as logged). The rows are what the record observed. Empty rows follow for AI use the record cannot see: generated images, video, voice or music, script, VFX, colour, sound mix, subtitles.
3. **Declaration for the Spanish cultural certificate (Orden CLT/641/2025).** The Orden's wording quoted in Spanish, two unchecked boxes and a signature line for the producer, with the sentence "This program makes no statement about human involvement."
4. **What the record saw and did not see.** Counts by origin and the reasons, time matches split into strong and weak, what became of the decisions made by AI calls through the bridge and of the time-matched ones by the last saved state (kept, changed later, removed later), time coverage between saves, what was already in the first saved state, agent log files not read in full, and what was never observed.
5. **Integrity.** The journal's chain result and head hash, the digest of the source file list, the record digest, and how to check them.
6. **Decisions made by AI calls through the bridge.** A table of them (the first 200; all decisions are in `decisions.csv`).
7. **Decisions with a time match to an AI agent's call (not attributed).** Only with `--agent-logs`: the time-matched decisions, each with its window marked strong (an hour or less between the two saves) or weak (longer).

In section 2 only strong time matches get a row, worded "Time match, not an attributed edit". Weak ones are counted in section 4: with saves hours apart, an agent call in the window says little. When nothing has an AI origin or a strong match, the row says how many decisions could not be attributed (for example "Origin cannot be determined for 847 of 847 decisions") and whether agent logs were read.

## The four origins

Every decision gets one of four labels. There is no "human" label, by design.

| Origin | Meaning |
|---|---|
| `via_bridge_ai` | A logged AI call through the bridge made this edit, and its effect matches the change between the two saves. |
| `other_agent_window` | Only with `--agent-logs`. A Claude Code or Codex session log on this computer shows a call to an editing tool of this editor in the same window between two saves. This is a time match only: the call may have been on another project open at the time, or undone. |
| `not_via_bridge` | No logged bridge AI call made it. This does NOT mean a person did it: an AI tool used outside the bridge lands here too. |
| `unresolved` | The record cannot tell, and gives the reason. |

Reasons for `unresolved` and `not_via_bridge` include: no earlier saved state to compare with; already in the first saved state; before the bridge's action log started on this computer; no bridge process ran during the window; the same clip touched by an AI call and something else; a Resolve project (the bridge does not log its own Resolve calls yet); the bridge's logs not used for this record.

A time match with another agent is weak when saves are far apart. The sheet says how many matches fall in a window of an hour or less between two saves.

## What the record does not say

- **Who sat at the keyboard.** No decision is labelled as made by a person.
- **Anything between two saves.** Edits made between two saves show up as one change at the later save. An edit undone before the next save is not seen.
- **Anything before the first saved state.** Clips already there were placed in a way the record did not observe. The sheet counts them.
- **Old history Premiere has deleted.** Premiere keeps only the most recent auto-saves (20 by default).
- **Effects, colour, titles, audio levels and mixing, keyframes.** The record compares clip placement only.
- **Whether footage, images, voice or music were generated by AI.** The record sees file names, not content.
- **AI tools that keep no log on this computer:** cloud assistants, a vendor's built-in AI, work done on another machine.

Fate ("changed later", "removed later") means the clip in the last saved state differs from what the AI decision left. The record does not say who changed it.

## Agent logs and privacy

Agent logs are read only with `--agent-logs`, and only on this computer:

- Claude Code: `~/.claude/projects/**/*.jsonl`
- Codex: `~/.codex/sessions/**/*.jsonl`

What counts as a possible edit: a call to an MCP server whose name says Premiere, Adobe, Resolve or DaVinci, and shell commands that drive an editor (Resolve's scripting module, `pk.js` editing commands, `osascript` to Premiere). Read-only tools (`get_*`, `list_*`, `status`, `ping` and similar) are ignored.

For each call the record keeps the agent, the session id, the time, the tool name and a short label. It never keeps prompts, code or command text. Nothing is sent anywhere. The record itself contains clip file names and sequence names, so share it only with people who may see them.

## Integrity check

```bash
node mcp-server/pk.js journal declare --check declaration.json
```

It re-checks:

- the record digest (SHA-256 of `declaration.json` without the digest field);
- the hash chain of the record's journal and its head hash;
- the hashes of `decisions.csv` and every `.otio` file;
- the SHA-256 of each source file still on disk (missing files are counted, changed files are listed).

This is an integrity check, not a signature. It shows changes made after the record was written. Whoever can rewrite every file can rewrite the hashes too. To fix the record in time, send the record digest to someone else when you make it, for example an email to the production or a notary.

The live journal the bridge keeps while you edit has had its own hash chain since 0.9: `pk.js journal verify`.

## OTIO namespace

One file per sequence, plain OTIO JSON (`Timeline.1`, `Stack.1`, `Track.1`, `Clip.2`, `Gap.1`, `ExternalReference.1`), so other tools can read it. The provenance is in metadata under the key `premiere_claude_bridge`, schema `pcb.provenance/1`. Tools that do not know the key keep it and ignore it.

Timeline level, `timeline.metadata.premiere_claude_bridge`:

| Field | Meaning |
|---|---|
| `schema` | `pcb.provenance/1` |
| `statement` | Fixed text: a record of what was observed, `not_via_bridge` does not mean a person made the edit |
| `project`, `sequence`, `sequence_id` | Names and id from the project |
| `fps`, `width`, `height` | From the sequence |
| `decisions` | Number of decisions in this sequence |
| `by_origin` | Counts by origin |
| `record_head_hash` | Head hash of the record's journal |
| `generated`, `tool`, `saved_state` | When the record was made, by which tool version, from which saved state |

Clip level, `clip.metadata.premiere_claude_bridge`: `schema` and `decisions`, the list of decisions on this clip's source fragment, each with:

| Field | Meaning |
|---|---|
| `id` | Event id in the record's journal |
| `t`, `from_t` | Time of the save that showed the change, and of the save before it |
| `type` | `trim_head`, `trim_tail`, `move`, `slip`, `split`, `speed`, `added`, `removed`, `move_track` and others |
| `origin`, `origin_reason` | One of the four origins and its reason |
| `tool` | The AI tool as logged, if any |
| `fate` | `kept`, `changed` or `removed` by the last saved state |
| `event_hash` | Hash of the event line in the journal |

Anyone can edit the metadata of an `.otio` file. The `--check` command compares the OTIO files with the hashes in `declaration.json`.

## Resolve notes

- Resolve keeps earlier states only as saved versions of the project, project backups (when they are switched on) and exported `.drp` files. Each one read is one saved state; nothing between them is seen. A `Project.db` alone is one state, the current one.
- The bridge does not log its own Resolve calls yet. Resolve decisions are `unresolved` (reason: host not tracked) unless an agent log matches with `--agent-logs`.
- Use `--as` to merge versioned projects into one history.
- A Resolve network database (PostgreSQL) is not read.

## Limits

- The record is only as complete as the saved states. Long gaps between saves make every origin less precise.
- Origins depend on logs that exist on this computer. A record made on another machine than the one used for the edit sees no agent logs.
- File names and sequence names are copied into the record as they are.
- Tested on macOS.

Checked so far: the director's own teaser project (Premiere 26), 20 auto-saves from 9 Sep to 6 Oct 2026, 29 sequences, 847 decisions in about 7 seconds; with agent logs, 771 of them fall in windows where a Claude Code session called editing tools (time match only): 392 in windows of an hour or less, 379 in longer ones. A whole Auto-Save folder of 107 auto-saves of 18 projects was read in about 50 seconds, including 18 GB of agent logs. On Resolve 21, five saved versions of one episode project merged with `--as` gave 4 decisions. 119 OTIO files with 13,238 clips were read back by opentimelineio 0.18.1.

## Next step (not done)

Adobe has announced a local MCP for Premiere (trade press, MAX 2026), so that Claude or ChatGPT can work in Premiere project files. DaVinci Resolve 21.1 supports integration with AI assistants such as Claude, Claude Code and ChatGPT Codex. Neither announcement mentions logging, provenance or AI disclosure.

- When those agents keep a session log on this computer, it will be read the same way as Claude Code and Codex logs are read now.
- Logs that live only in a vendor's cloud are not visible to this record.
- If a vendor offers an export of agent actions, reading it would be a new reader in `lib/agentlogs.js`.

None of this is implemented yet.
