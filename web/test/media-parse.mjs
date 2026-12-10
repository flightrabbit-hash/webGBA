// 시험용 녹화 파일 해석(조각 MP4 · WebM) — 트랙 · 표본(자리 · 크기 · 길이 · 키 프레임). 외부 패키지 없음.
function boxes(buf, start, end) {
  const out = [];
  let at = start;
  while (at + 8 <= end) {
    let size = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    let head = 8;
    if (size === 1) {
      size = Number(buf.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) size = end - at;
    if (size < head || at + size > end) break;
    out.push({ type, start: at, head, end: at + size });
    at += size;
  }
  return out;
}
const kids = (buf, box, skip = 0) => boxes(buf, box.start + box.head + skip, box.end);
const hex2 = (n) => n.toString(16).padStart(2, "0");

export function parseMp4(buf) {
  const top = boxes(buf, 0, buf.length);
  const tracks = new Map();
  const trex = new Map();
  const moov = top.find((b) => b.type === "moov");
  if (!moov) throw new Error("moov 없음");
  for (const b of kids(buf, moov)) {
    if (b.type === "trak") {
      const t = { samples: [] };
      for (const c of kids(buf, b)) {
        if (c.type === "tkhd") t.id = buf.readUInt32BE(c.start + 12 + (buf[c.start + 8] === 1 ? 16 : 8));
        if (c.type !== "mdia") continue;
        for (const d of kids(buf, c)) {
          if (d.type === "mdhd") t.timescale = buf.readUInt32BE(d.start + 12 + (buf[d.start + 8] === 1 ? 16 : 8));
          if (d.type === "hdlr") t.kind = buf.toString("latin1", d.start + 16, d.start + 20) === "vide" ? "video" : buf.toString("latin1", d.start + 16, d.start + 20) === "soun" ? "audio" : "other";
          if (d.type !== "minf") continue;
          for (const e of kids(buf, d)) {
            if (e.type !== "stbl") continue;
            for (const f of kids(buf, e)) {
              if (f.type !== "stsd") continue;
              const entry = boxes(buf, f.start + f.head + 8, f.end)[0];
              t.entry = entry?.type ?? "";
              if (entry && (entry.type === "avc1" || entry.type === "avc3")) {
                const avcC = boxes(buf, entry.start + 8 + 78, entry.end).find((x) => x.type === "avcC");
                if (avcC) {
                  t.desc = buf.subarray(avcC.start + 8, avcC.end);
                  t.codec = `avc1.${hex2(t.desc[1])}${hex2(t.desc[2])}${hex2(t.desc[3])}`;
                }
                t.width = buf.readUInt16BE(entry.start + 8 + 24);
                t.height = buf.readUInt16BE(entry.start + 8 + 26);
              } else if (entry && entry.type === "vp09") {
                t.codec = "vp09.00.10.08";
                t.width = buf.readUInt16BE(entry.start + 8 + 24);
                t.height = buf.readUInt16BE(entry.start + 8 + 26);
              }
            }
          }
        }
      }
      tracks.set(t.id, t);
    }
    if (b.type === "mvex") {
      for (const c of kids(buf, b)) if (c.type === "trex") trex.set(buf.readUInt32BE(c.start + 12), { dur: buf.readUInt32BE(c.start + 20), size: buf.readUInt32BE(c.start + 24), flags: buf.readUInt32BE(c.start + 28) });
    }
  }
  for (const m of top.filter((b) => b.type === "moof")) {
    for (const traf of kids(buf, m).filter((b) => b.type === "traf")) {
      let tf = null;
      let base = m.start;
      let dur = 0;
      let size = 0;
      let flags = 0;
      let time = null;
      let next = null;
      for (const c of kids(buf, traf)) {
        const fl = buf.readUInt32BE(c.start + 8) & 0xffffff;
        let p = c.start + 12;
        if (c.type === "tfhd") {
          const id = buf.readUInt32BE(p);
          p += 4;
          tf = tracks.get(id);
          const d = trex.get(id) ?? { dur: 0, size: 0, flags: 0 };
          dur = d.dur;
          size = d.size;
          flags = d.flags;
          if (fl & 1) {
            base = Number(buf.readBigUInt64BE(p));
            p += 8;
          }
          if (fl & 2) p += 4;
          if (fl & 8) {
            dur = buf.readUInt32BE(p);
            p += 4;
          }
          if (fl & 0x10) {
            size = buf.readUInt32BE(p);
            p += 4;
          }
          if (fl & 0x20) flags = buf.readUInt32BE(p);
        } else if (c.type === "tfdt") {
          time = buf[c.start + 8] === 1 ? Number(buf.readBigUInt64BE(p)) : buf.readUInt32BE(p);
        } else if (c.type === "trun" && tf) {
          const n = buf.readUInt32BE(p);
          p += 4;
          let off = next ?? base;
          if (fl & 1) {
            off = base + buf.readInt32BE(p);
            p += 4;
          }
          let firstFlags = null;
          if (fl & 4) {
            firstFlags = buf.readUInt32BE(p);
            p += 4;
          }
          for (let i = 0; i < n; i++) {
            let sd = dur;
            let ss = size;
            let sf = i === 0 && firstFlags !== null ? firstFlags : flags;
            if (fl & 0x100) {
              sd = buf.readUInt32BE(p);
              p += 4;
            }
            if (fl & 0x200) {
              ss = buf.readUInt32BE(p);
              p += 4;
            }
            if (fl & 0x400) {
              sf = buf.readUInt32BE(p);
              p += 4;
            }
            if (fl & 0x800) p += 4;
            tf.samples.push({ offset: off, size: ss, dur: sd, key: !(sf & 0x10000), time });
            if (time !== null) time += sd;
            off += ss;
          }
          next = off;
        }
      }
    }
  }
  return [...tracks.values()].map((t) => ({
    kind: t.kind,
    entry: t.entry,
    codec: t.codec ?? "",
    desc: t.desc ?? null,
    width: t.width ?? 0,
    height: t.height ?? 0,
    samples: t.samples,
    seconds: t.timescale ? t.samples.reduce((a, s) => a + s.dur, 0) / t.timescale : 0,
    timescale: t.timescale,
  }));
}

function vint(buf, at, keep) {
  const b = buf[at];
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(b & mask)) {
    mask >>= 1;
    len++;
  }
  let v = keep ? b : b & (mask - 1);
  let unknown = (b & (mask - 1)) === mask - 1;
  for (let i = 1; i < len; i++) {
    v = v * 256 + buf[at + i];
    if (buf[at + i] !== 255) unknown = false;
  }
  return { v, len, unknown };
}
const uintAt = (buf, at, n) => {
  let v = 0;
  for (let i = 0; i < n; i++) v = v * 256 + buf[at + i];
  return v;
};

export function parseWebm(buf) {
  const MASTER = new Set([0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0x1f43b675, 0xa0]);
  const tracks = [];
  let cur = null;
  let cluster = 0;
  let scale = 1000000;
  let at = 0;
  while (at < buf.length) {
    const id = vint(buf, at, true);
    const sz = vint(buf, at + id.len, false);
    const data = at + id.len + sz.len;
    if (MASTER.has(id.v)) {
      if (id.v === 0xae) tracks.push((cur = { samples: [] }));
      at = data;
      continue;
    }
    const end = sz.unknown ? buf.length : data + sz.v;
    if (id.v === 0xd7 && cur) cur.number = uintAt(buf, data, sz.v);
    else if (id.v === 0x83 && cur) cur.type = uintAt(buf, data, sz.v);
    else if (id.v === 0x86 && cur) cur.codecId = buf.toString("latin1", data, end);
    else if (id.v === 0x2ad7b1) scale = uintAt(buf, data, sz.v);
    else if (id.v === 0xe7) cluster = uintAt(buf, data, sz.v);
    else if (id.v === 0xa3 || id.v === 0xa1) {
      const tn = vint(buf, data, false);
      const tc = buf.readInt16BE(data + tn.len);
      const flags = buf[data + tn.len + 2];
      const t = tracks.find((x) => x.number === tn.v);
      if (t) t.samples.push({ offset: data + tn.len + 3, size: end - (data + tn.len + 3), key: id.v === 0xa3 ? Boolean(flags & 0x80) : t.samples.length === 0, time: ((cluster + tc) * scale) / 1000 });
    }
    at = end;
  }
  return tracks.map((t) => {
    const times = t.samples.map((s) => s.time);
    const step = times.length > 1 ? (times.at(-1) - times[0]) / (times.length - 1) : 0;
    return {
      kind: t.type === 1 ? "video" : t.type === 2 ? "audio" : "other",
      entry: t.codecId,
      codec: t.codecId === "V_VP9" ? "vp09.00.10.08" : t.codecId === "V_VP8" ? "vp8" : "",
      desc: null,
      width: 0,
      height: 0,
      samples: t.samples,
      seconds: times.length ? (times.at(-1) - times[0] + step) / 1e6 : 0,
      timescale: 1e6,
    };
  });
}

