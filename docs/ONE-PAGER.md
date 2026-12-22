# premiere-claude-bridge: an open record of AI use in film editing

## The problem

Funds, festivals and public bodies now ask producers to declare how AI was used in a film. The producer signs, but has little to base it on. Editing programs keep project files and auto-saves. They do not keep a record of which edit decisions an AI agent made.

## What it does

premiere-claude-bridge reads the saved states of a film's edit in Adobe Premiere Pro or DaVinci Resolve and builds a provenance record in one command:

- every edit decision it can reconstruct from save to save (trims, moves, cuts, clips placed and removed);
- the origin of each decision, as far as the logs on that computer allow: a logged AI call through the bridge, a time match with a Claude Code or Codex session log, no logged bridge AI call, or cannot tell (with the reason);
- what became of the decisions made by AI calls through the bridge by the final save: kept, changed later or removed later;
- what the record did not see: time between saves, what was already in the first save, effects and colour, generated media, AI tools that keep no log on the computer.

It works on a film that is already edited. Nothing has to be installed from day one. There is no "human" label: statements about human involvement are left to the producer to sign. The output is a sheet for the producer (with the fields of the Goya 2027 rules and the Spanish cultural certificate declaration), JSON, CSV, OpenTimelineIO files with provenance in metadata, and a hash-chained journal with an integrity check. It is a record, not a certificate and not a signature.

## Already checked

- The editor's journal: 100 real auto-saves of four projects, 3811 decisions, and live on an open project.
- The director's own teaser project (Premiere 26): 20 auto-saves from 9 Sep to 6 Oct 2026, 29 sequences, 847 decisions rebuilt in about 7 seconds. With agent logs, 771 of them fall in windows where a Claude Code session called editing tools (time match only): 392 in windows of an hour or less, 379 in longer ones.
- A whole Auto-Save folder: 107 auto-saves of 18 projects in about 50 seconds, including 18 GB of agent logs.
- DaVinci Resolve 21: five saved versions of one episode project merged into one history (4 decisions).
- 119 OpenTimelineIO files with 13,238 clips read back by opentimelineio 0.18.1.
- 267 JavaScript tests and the Python core tests pass.

## Who it is for

- Producers who sign AI declarations.
- Funds, festivals and film academies that receive them.
- Insurers and distributors who ask about AI in a delivered film.
- Editors who want a plain account of what an agent did in their project.

## Why now

- **Goya 2027**, 41st rules, art. 3.4.3: every entered work needs an AI declaration with at least the phases, the nature and purpose of use, and the tools. Art. 3.4.4 lets the Academy ask for the workflow, the tools, and documentation of the creative process and of the degree of human intervention.
- **Orden CLT/641/2025** (Spain): the cultural certificate application includes a declaration that the work was not created wholly and exclusively by generative AI and, where generative AI was used, that there was relevant human intervention.
- Neither rule requires a log. This record is a way to support the declaration.
- **Editors are opening to AI agents.** Adobe has announced a local MCP for Premiere (trade press, MAX 2026). DaVinci Resolve 21.1 supports integration with AI assistants such as Claude, Claude Code and ChatGPT Codex. Neither announcement mentions an edit-level log, provenance or AI disclosure.

## Open source model

The core is MIT-licensed and stays free: the reader for Premiere and Resolve, the origins, the producer sheet, OTIO export, the integrity check. A paid layer may come later for organisations: signing as a cloud service, a producer workspace across films, and a verification API for funds and festivals. No prices are set.

## Roadmap

1.0 record + producer sheet (now) → C2PA signing through a cloud signing service (the key is not on the editor's laptop) → UXP panel for Premiere → Avid via OTIO

## Contact

See [DATA.md](../DATA.md). Repository: https://github.com/koptsev63/premiere-claude-bridge
