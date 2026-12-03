#!/usr/bin/env node
// The headless recorder's entry point (0.9). See lib/recorder.js.
//   node recorder.js run                  stdio side of the invisible CEP extension (not for people)
//   node recorder.js status               what the panel shows, as JSON
//   node recorder.js summary [--project P] today's decisions by origin + chain check for a project
//   node recorder.js cuesheet [--project P] write the AI cue sheet (same as pk.js journal cuesheet)
//   node recorder.js off | on             the off switch (~/.premiere-bridge/recorder-off)
//   node recorder.js mode [file|live]     show or set how it records (file = saved projects, default)
//   node recorder.js config               write ~/.premiere-bridge/config.json (where the bridge and node are)

import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as R from "./lib/recorder.js";
import * as JR from "./lib/journal.js";
import { journalCueSheet } from "./lib/ops.js";

const here = dirname(fileURLToPath(import.meta.url));
const [cmd = "status", ...rest] = process.argv.slice(2);
const opt = (name) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined; };
const print = (o) => process.stdout.write(JSON.stringify(o, null, 2) + "\n");

function projectDir() {
  const p = opt("project") || rest.find((a) => !a.startsWith("--"));
  if (p) return JR.journalDir(p);
  return R.readStatus()?.dir || null;
}

try {
  if (cmd === "run") {
    R.serveStdio({ onEnd: () => process.exit(0) });
  } else if (cmd === "status") {
    print({ off: R.isOff(), status: R.readStatus() });
  } else if (cmd === "summary") {
    print({ off: R.isOff(), ...R.journalSummary(projectDir()) });
  } else if (cmd === "cuesheet") {
    const d = projectDir();
    if (!d) throw new Error("cuesheet: no project given and the recorder has not seen one");
    print(journalCueSheet({ dir: d }));
  } else if (cmd === "off" || cmd === "on") {
    print({ off: R.setOff(cmd === "off") });
  } else if (cmd === "mode") {
    const m = rest.find((a) => !a.startsWith("--"));
    print(m ? R.setMode(m) : { mode: R.readMode() });
  } else if (cmd === "config") {
    const version = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
    print(R.writeBridgeConfig({ bridgePath: here, version }));
  } else {
    throw new Error("recorder.js: run | status | summary | cuesheet | off | on | mode [file|live] | config");
  }
} catch (e) {
  print({ error: (e.data && e.data.error) || e.message });
  process.exitCode = 1;
}
