// A synthetic .prproj in the object graph Premiere 26 writes (lib/prproj.js
// header), sized like a real one: a real 254-clip project is ~5 MB of XML,
// most of it effect parameters, so every clip here carries ~20 KB of them.
// Used by the parse benchmark in test/recorder-file.test.js.
import { gzipSync } from "node:zlib";

const VIDEO = "228cda18-3625-4d2d-951e-348879e4ed93", AUDIO = "80b8e3d5-6dca-4195-aefb-cb5f407ab009";
const TPS = 254016000000;

// clips: total clips on the timeline, split over `sequences` sequences, each with
// one video and one audio track. `fillerPerClip` effect-parameter objects per clip.
export function bigProjectXml({ clips = 2000, sequences = 4, fillerPerClip = 24, shift = 0 } = {}) {
  const out = ['<?xml version="1.0" encoding="UTF-8" ?>\n<PremiereData Version="3">'];
  let id = 1000;
  const next = () => String(id++);
  const per = Math.ceil(clips / sequences);
  let made = 0;
  for (let s = 0; s < sequences && made < clips; s++) {
    const vg = next(), ag = next(), vt = `vt-${s}`, at = `at-${s}`;
    const n = Math.min(per, clips - made);
    const vItems = [], aItems = [];
    for (let i = 0; i < n; i++) {
      const item = next(), sub = next(), clip = next(), src = next(), media = `m-${s}-${i}`;
      const start = (i * 2 + (i === 0 ? 0 : shift)) * TPS, end = (i * 2 + 2) * TPS;
      (i % 4 === 3 ? aItems : vItems).push(`<TrackItem Index="${i}" ObjectRef="${item}"/>`);
      const tag = i % 4 === 3 ? "AudioClipTrackItem" : "VideoClipTrackItem";
      out.push(`<${tag} ObjectID="${item}" ClassID="x" Version="8"><ClipTrackItem Version="8"><TrackItem Version="4">${start ? `<Start>${start}</Start>` : ""}<End>${end}</End></TrackItem><SubClip ObjectRef="${sub}"/></ClipTrackItem></${tag}>`);
      out.push(`<SubClip ObjectID="${sub}" ClassID="x" Version="6"><Clip ObjectRef="${clip}"/><Name>shot_${s}_${i}.mp4</Name></SubClip>`);
      out.push(`<VideoClip ObjectID="${clip}" ClassID="x" Version="11"><Clip Version="18"><Source ObjectRef="${src}"/><InPoint>${i * TPS}</InPoint><OutPoint>${(i + 2) * TPS}</OutPoint></Clip></VideoClip>`);
      out.push(`<VideoMediaSource ObjectID="${src}" ClassID="x" Version="2"><MediaSource Version="4"><Media ObjectURef="${media}"/></MediaSource></VideoMediaSource>`);
      out.push(`<Media ObjectUID="${media}" ClassID="x" Version="30"><FilePath>/Volumes/RAID/footage/day${s}/shot_${s}_${i}.mp4</FilePath><Title>shot_${s}_${i}.mp4</Title></Media>`);
      for (let f = 0; f < fillerPerClip; f++) {
        out.push(`<VideoComponentParam ObjectID="${next()}" ClassID="fe47129e-2b3e-4b6c-9a1e-7b1c2c3d4e5f" Version="10"><ParameterID>${f}</ParameterID><Name>Param ${f}</Name><IsTimeVarying>false</IsTimeVarying><StartKeyframe>-91445760000000000,${(f * 0.37).toFixed(6)},0,0,0,0,0,0,5,4,0,0,0,0</StartKeyframe><CurrentValue>${(f * 0.37).toFixed(6)}</CurrentValue><UpperBound>100.</UpperBound><LowerBound>0.</LowerBound><ParameterControlType>2</ParameterControlType><Padding>${"x".repeat(500)}</Padding></VideoComponentParam>`);
      }
    }
    out.push(`<Sequence ObjectUID="seq-${s}" ClassID="x" Version="12"><Node/><TrackGroups Version="1"><TrackGroup Version="1" Index="0"><First>${VIDEO}</First><Second ObjectRef="${vg}"/></TrackGroup><TrackGroup Version="1" Index="1"><First>${AUDIO}</First><Second ObjectRef="${ag}"/></TrackGroup></TrackGroups><Name>SEQ ${s}</Name></Sequence>`);
    out.push(`<VideoTrackGroup ObjectID="${vg}" ClassID="x" Version="13"><TrackGroup Version="1"><Tracks Version="1"><Track Index="0" ObjectURef="${vt}"/></Tracks><FrameRate>10160640000</FrameRate></TrackGroup><FrameRect>0,0,1920,1080</FrameRect></VideoTrackGroup>`);
    out.push(`<AudioTrackGroup ObjectID="${ag}" ClassID="x" Version="13"><TrackGroup Version="1"><Tracks Version="1"><Track Index="0" ObjectURef="${at}"/></Tracks></TrackGroup></AudioTrackGroup>`);
    out.push(`<VideoClipTrack ObjectUID="${vt}" ClassID="x" Version="1"><ClipTrack Version="2"><ClipItems Version="3"><TrackItems Version="1">${vItems.join("")}</TrackItems></ClipItems></ClipTrack></VideoClipTrack>`);
    out.push(`<AudioClipTrack ObjectUID="${at}" ClassID="x" Version="1"><ClipTrack Version="2"><ClipItems Version="3"><TrackItems Version="1">${aItems.join("")}</TrackItems></ClipItems></ClipTrack></AudioClipTrack>`);
    made += n;
  }
  out.push("</PremiereData>");
  return out.join("\n");
}

// Gzipped, as Premiere saves it.
export const bigProject = (opts) => gzipSync(Buffer.from(bigProjectXml(opts), "utf8"));
