// Resolve test files built by hand: a .drp (zip of XML) and a Project.db (SQLite),
// in the shapes Resolve 20 and 21 write (lib/drp.js header). Shared by drp.test.js and declare.test.js.
import * as Z from "node:zlib";
import * as R from "../../lib/drp.js";
const { deflateRawSync } = Z;
const crc32 = Z.crc32 || (() => 0); // the reader does not check it; Node before 22.2 has no zlib.crc32

// ---- building a .drp --------------------------------------------------------

export const dbl = (v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return b.toString("hex"); };
export const fr = (fps) => dbl(fps) + "0000000000000000";
export const res = (w, h) => { const b = Buffer.alloc(16); b.writeBigUInt64BE(BigInt(w), 0); b.writeBigUInt64BE(BigInt(h), 8); return b.toString("hex"); };
export const ext = (start, len) => dbl(start) + dbl(len);
export const PLAIN = "02" + "3ff0000000000000"; // 0x02 + a double: a clip at normal speed

// Qt map with KeyframesBA -> {"0": {X, Y}, "1": {X, Y}}, as Resolve writes a retime.
export function qstr(s) { const b = Buffer.from(s, "utf16le").swap16(); const h = Buffer.alloc(4); h.writeUInt32BE(b.length); return Buffer.concat([h, b]); }
export function qmapBuf(entries) {
  const parts = [Buffer.from([0, 0, 0, 1]), Buffer.alloc(4)];
  parts[1].writeUInt32BE(entries.length);
  for (const [k, t, v] of entries) {
    parts.push(qstr(k));
    const tb = Buffer.alloc(5); tb.writeUInt32BE(t); parts.push(tb);
    if (t === 6) { const d = Buffer.alloc(8); d.writeDoubleBE(v); parts.push(d); }
    else { const l = Buffer.alloc(4); l.writeUInt32BE(v.length); parts.push(l, v); }
  }
  return Buffer.concat(parts);
}
export function timemap(points) {
  const kf = qmapBuf(points.map(([x, y], i) => [String(i), 12, qmapBuf([["X", 6, x], ["Y", 6, y]])]));
  return qmapBuf([["KeyframesBA", 12, kf]]).toString("hex");
}

export function item(type, { name, start, dur, cin = "", path = "", map = PLAIN, mfps = 24 }) {
  return `<Element><Sm2Ti${type} DbId="${Math.random().toString(16).slice(2)}"><FieldsBlob/><PrettyType/><Name>${name}</Name><Start>${start}</Start><Duration>${dur}</Duration><In>${cin}</In>`
    + (type.endsWith("Clip") ? `<MediaFilePath>${path}</MediaFilePath><MediaFrameRate>${fr(mfps)}</MediaFrameRate><MediaTimemapBA>${map}</MediaTimemapBA>` : "")
    + `<Thumbnail><BtThumnail DbId="t"><Buffer/></BtThumnail></Thumbnail></Sm2Ti${type}></Element>`;
}
export function track(seq, items) { return `<Element><Sm2TiTrack DbId="${Math.random().toString(16).slice(2)}"><Type>0</Type><Sequence>${seq}</Sequence><Items>${items.join("")}</Items></Sm2TiTrack></Element>`; }
export function container(seq, video, audio = []) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Sm2SequenceContainer DbId="c-${seq}"><FieldsBlob/><VideoTrackVec>${video.map((t) => track(seq, t)).join("")}</VideoTrackVec><AudioTrackVec>${audio.map((t) => track(seq, t)).join("")}</AudioTrackVec><SubtitleTrackVec/></Sm2SequenceContainer>`;
}
export function mpFolder(timelines) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Sm2MpFolder DbId="f"><Name>Master</Name><MediaVec>` + timelines.map((t) => `<Element><Sm2MpTimelineClip DbId="mp-${t.id}"><Name>${t.name}</Name><TimelineSharedHandle><Sm2Timeline DbId="${t.id}"><Name>${t.name}</Name><Sequence><Sm2Sequence DbId="${t.seq}"><MediaExtents>${ext(t.start, 60)}</MediaExtents><FrameRate>${fr(t.fps)}</FrameRate><Resolution>${res(t.w, t.h)}</Resolution></Sm2Sequence></Sequence></Sm2Timeline></TimelineSharedHandle></Sm2MpTimelineClip></Element>`).join("")
    + `<Element><Sm2MpCompoundClip DbId="cc"><Name>Compound Clip 1</Name><Sequence><Sm2Sequence DbId="seq-compound"><FrameRate>${fr(24)}</FrameRate></Sm2Sequence></Sequence></Sm2MpCompoundClip></Element></MediaVec></Sm2MpFolder>`;
}

export function zip(files) {
  const locals = [], centrals = [];
  let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = deflateRawSync(raw), n = Buffer.from(name);
    const crc = crc32(raw);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, n, data); centrals.push(ch, n);
    off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length / 2, 8); end.writeUInt16LE(centrals.length / 2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

// A cut at 24 fps starting at 01:00:00:00 (86400). `trim` shortens the second shot's head.
export function drp({ project = "Клиент Промо", trim = 0 } = {}) {
  const T0 = 86400;
  const v1 = [
    item("VideoClip", { name: "A001_hero.mov", start: T0, dur: 48, cin: "100", path: "/Volumes/Client/A001_hero.mov" }),
    item("VideoClip", { name: "B002_crowd.mov", start: T0 + 48 + trim, dur: 24 - trim, cin: String(10 + trim) + "|" + dbl(0.4), path: "/Volumes/Client/B002_crowd.mov" }),
    // played backwards over a 100-frame source (Xmax 100/24 s): clip frames 0..23 show source 99..76
    item("VideoClip", { name: "C003_orbit.mov", start: T0 + 72, dur: 24, cin: "0", path: "/Volumes/Client/C003_orbit.mov", map: timemap([[0, 100 / 24], [100 / 24, 0]]) }),
  ];
  const v2 = [item("Generator", { name: "Solid Color", start: T0, dur: 24 })];
  const a1 = [item("AudioClip", { name: "music.wav", start: T0, dur: 96, cin: "0", path: "/Volumes/Client/music.wav" })];
  return zip({
    "project.xml": `<?xml version="1.0"?><SM_Project DbId="p"><ProjectName>${project}</ProjectName></SM_Project>`,
    "MediaPool/Master/MpFolder.xml": mpFolder([{ id: "tl-1", seq: "seq-1", name: "Промо v3", fps: 24, w: 1920, h: 1080, start: 3600 }]),
    "SeqContainer/c1.xml": container("seq-1", [v1, v2], [a1]),
    "SeqContainer/c2.xml": container("seq-compound", [[item("VideoClip", { name: "inner.mov", start: 0, dur: 10, cin: "0" })]]),
    "lut/big.cube": "LUT",
  });
}

// ---- readers ----------------------------------------------------------------

// ---- Project.db ---------------------------------------------------------------

export const SQL = R.sqlite();

export function projectDb(file, { project = "Клиент Промо", trim = 0 } = {}) {
  const db = new SQL.DatabaseSync(file);
  db.exec(`CREATE TABLE SM_Project (SM_Project_id TEXT, ProjectName TEXT);
    CREATE TABLE Sm2Timeline (Sm2Timeline_id TEXT, Name TEXT, Sequence TEXT);
    CREATE TABLE Sm2Sequence (Sm2Sequence_id TEXT, FrameRate BLOB, Resolution BLOB, MediaExtents BLOB);
    CREATE TABLE Sm2TiTrack (Sm2TiTrack_id TEXT, Type INTEGER, Sequence TEXT);
    CREATE TABLE Sm2SequenceContainer_Sm2TiTrack (DbOwner TEXT, DbAssociate TEXT, DbPropertyName TEXT, DbIndex INTEGER);
    CREATE TABLE Sm2TiItem (Sm2TiItem_id TEXT, DbType TEXT, Name TEXT, Start TEXT, Duration TEXT, "In" TEXT, MediaFilePath TEXT, MediaTimemapBA BLOB, MediaFrameRate BLOB, Sm2TiTrack_id TEXT);
    CREATE TABLE Sm2TiItem_Sm2TiTrack (DbOwner TEXT, DbAssociate TEXT, DbPropertyName TEXT, DbIndex INTEGER);`);
  const h = (x) => Buffer.from(x, "hex");
  db.prepare("INSERT INTO SM_Project VALUES ('p', ?)").run(project);
  db.prepare("INSERT INTO Sm2Timeline VALUES ('tl-1', 'Промо v3', 'seq-1')").run();
  db.prepare("INSERT INTO Sm2Sequence VALUES ('seq-1', ?, ?, ?)").run(h(fr(24)), h(res(1080, 1920)), h(ext(3600, 60)));
  db.prepare("INSERT INTO Sm2TiTrack VALUES ('v1', 0, 'seq-1'), ('a1', 1, 'seq-1')").run();
  db.prepare("INSERT INTO Sm2SequenceContainer_Sm2TiTrack VALUES ('c', 'v1', 'VideoTrackVec', 0), ('c', 'a1', 'AudioTrackVec', 0)").run();
  const add = db.prepare("INSERT INTO Sm2TiItem VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  add.run("i1", "Sm2TiVideoClip", "A001_hero.mov", "86400", "48", "100", "/Volumes/Client/A001_hero.mov", h(PLAIN), h(fr(24)), "v1");
  add.run("i2", "Sm2TiVideoClip", "B002_crowd.mov", String(86448 + trim), String(24 - trim), String(10 + trim), "/Volumes/Client/B002_crowd.mov", h(PLAIN), h(fr(24)), "v1");
  add.run("i3", "Sm2TiAudioClip", "music.wav", "86400", "72", "0", "/Volumes/Client/music.wav", h(PLAIN), h(fr(24)), "a1");
  db.close();
}

