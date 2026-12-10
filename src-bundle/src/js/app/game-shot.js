export const SHOT_KINDS = Object.freeze(["scaled", "raw", "filter"]);
export const SHOT_DEFAULT = "scaled";
export const SHOT_SCALE_MAX = 4;
export const SHOT_LONG_MAX = 1280;
export const SHOT_FOLDER = "webGBA";

export const shotKind = (value) => (SHOT_KINDS.includes(value) ? value : SHOT_DEFAULT);
export const shotScale = (w, h) => Math.max(1, Math.min(SHOT_SCALE_MAX, Math.floor(SHOT_LONG_MAX / Math.max(1, w, h))));

const BAD_NAME = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g;
const NAME_MAX = 60;
const pad2 = (n) => String(n).padStart(2, "0");

export function shotStamp(when = new Date()) {
  return `${when.getFullYear()}${pad2(when.getMonth() + 1)}${pad2(when.getDate())}_${pad2(when.getHours())}${pad2(when.getMinutes())}${pad2(when.getSeconds())}`;
}

export function shotName(title, ext = "png", when = new Date()) {
  const base =
    String(title ?? "")
      .replace(BAD_NAME, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, NAME_MAX)
      .replace(/^[. ]+|[. ]+$/g, "") || "webGBA";
  return `${base}_${shotStamp(when)}.${ext}`;
}

export async function grabFrame(player) {
  const host = player?.host;
  if (!host) return null;
  if (host.script) return typeof host.shot === "function" ? host.shot() : null;
  const c = player.canvas;
  if (!c?.width || !c.height) return null;
  return player.ctx.getImageData(0, 0, c.width, c.height);
}

export function scaleImage(image, k) {
  const w = image.width;
  const h = image.height;
  const W = w * k;
  const out = new ImageData(W, h * k);
  const src = new Uint32Array(image.data.buffer, image.data.byteOffset, w * h);
  const dst = new Uint32Array(out.data.buffer);
  const row = new Uint32Array(W);
  const solid = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1 ? 0xff000000 : 0xff;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) row.fill(src[y * w + x] | solid, x * k, x * k + k);
    for (let i = 0; i < k; i++) dst.set(row, (y * k + i) * W);
  }
  return out;
}

export function imageCanvas(image) {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext("2d").putImageData(image, 0, 0);
  return canvas;
}

export async function makeShot(player, { kind = SHOT_DEFAULT, filter = null } = {}) {
  const frame = await grabFrame(player);
  if (!frame) return null;
  const want = shotKind(kind);
  const k = want === "raw" ? 1 : shotScale(frame.width, frame.height);
  let canvas = null;
  let used = want;
  if (want === "filter" && typeof filter === "function") {
    try {
      canvas = filter(imageCanvas(scaleImage(frame, 1)), frame.width * k, frame.height * k);
    } catch {
      canvas = null;
    }
  }
  if (!canvas) {
    if (want === "filter") used = "scaled";
    canvas = imageCanvas(scaleImage(frame, k));
  }
  return { frame, canvas, scale: k, kind: used, width: canvas.width, height: canvas.height };
}

export const canvasPng = (canvas) => new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG"))), "image/png"));

export function canvasPngNow(canvas) {
  const url = canvas.toDataURL("image/png");
  const text = atob(url.slice(url.indexOf(",") + 1));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

export const REC_TYPES = Object.freeze([
  "video/mp4;codecs=avc1.640028,mp4a.40.2",
  "video/mp4;codecs=avc1.4d401f,mp4a.40.2",
  "video/mp4;codecs=avc1.42e01f,mp4a.40.2",
  "video/mp4;codecs=avc1.640028,opus",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
]);
export const REC_MAX_MS = 30 * 60 * 1000;
export const REC_SLICE_MS = 1000;
export const REC_VIDEO_BPS = 6000000;
export const REC_AUDIO_BPS = 128000;
const REC_WATCH_MS = 200;
const REC_DRAIN_MS = 150;
const WARM_MS = 6000;
const WARM_BYTES = 1500;
const warmed = new Set();

const nextPaint = () =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, 50);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });

export async function warmRecorder(type) {
  const video = String(type).split(",")[0];
  if (!video || warmed.has(video)) return 0;
  const begin = performance.now();
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d", { alpha: false });
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0];
  const mr = new MediaRecorder(stream, { mimeType: video });
  let bytes = 0;
  mr.ondataavailable = (event) => (bytes += event.data?.size ?? 0);
  mr.start(100);
  for (let i = 0; bytes < WARM_BYTES && performance.now() - begin < WARM_MS; i++) {
    ctx.fillStyle = i % 2 ? "#000" : "#fff";
    ctx.fillRect(0, 0, 64, 64);
    track.requestFrame();
    await nextPaint();
  }
  const done = new Promise((resolve) => (mr.onstop = resolve));
  mr.stop();
  await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 2000))]);
  track.stop();
  if (bytes >= WARM_BYTES) warmed.add(video);
  return Math.round(performance.now() - begin);
}

export function recType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  return REC_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}
export const recExt = (type) => (String(type).startsWith("video/mp4") ? "mp4" : "webm");

const even = (n) => (n + 1) & ~1;

export class GameRecorder {
  constructor({ player, type = recType(), onData, onEnd, onPause, maxMs = REC_MAX_MS, edges = false }) {
    this.player = player;
    this.type = type;
    this.onData = onData;
    this.onEnd = onEnd ?? (() => {});
    this.onPause = onPause ?? (() => {});
    this.maxMs = maxMs;
    this.edges = edges;
    this.on = false;
    this.frames = 0;
    this.bytes = 0;
    this.chunks = 0;
    this.chain = Promise.resolve();
    this.error = "";
    this.first = null;
    this.last = null;
    this.ranMs = 0;
    this.lastAt = 0;
    this.held = false;
    this.why = "";
    this.width = 0;
    this.height = 0;
    this.scale = 1;
    this.audio = false;
    this.ended = null;
  }

  get ext() {
    return recExt(this.type);
  }

  get elapsedMs() {
    return this.ranMs + (this.on && !this.held && this.lastAt ? performance.now() - this.lastAt : 0);
  }

  push(data) {
    const first = this.chunks === 0;
    this.chunks++;
    this.chain = this.chain.then(async () => {
      if (this.error) return;
      try {
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
        this.bytes += bytes.byteLength;
        await this.onData(bytes, first);
      } catch (error) {
        this.error = String(error?.message ?? error);
        this.stop("error");
      }
    });
  }

  async start() {
    const player = this.player;
    const host = player?.host;
    if (!host) throw new Error("no game");
    if (!this.type) throw new Error("MediaRecorder");
    this.ended = new Promise((resolve) => (this.endDone = resolve));
    this.starting = true;
    try {
      if (!host.script) this.warmMs = await warmRecorder(this.type);
      if (this.cancelled) {
        this.why = this.cancelled;
        this.finish();
        return;
      }
      if (host.script) await this.startScript(host);
      else this.startCanvas(player);
    } catch (error) {
      this.endDone?.({ why: "error", error: String(error?.message ?? error), frames: 0, bytes: 0, ms: 0 });
      throw error;
    } finally {
      this.starting = false;
    }
    this.on = true;
    this.lastAt = performance.now();
    this.held = false;
    this.watch = setInterval(() => this.check(), REC_WATCH_MS);
    this.check();
    if (this.cancelled) this.stop(this.cancelled);
  }

  startCanvas(player) {
    const src = player.canvas;
    const w = src.width;
    const h = src.height;
    const k = shotScale(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = even(w * k);
    canvas.height = even(h * k);
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.imageSmoothingEnabled = false;
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const audio = player.audio;
    let tap = null;
    if (audio?.ac && audio.node && audio.ac.state !== "closed") {
      try {
        const dest = audio.ac.createMediaStreamDestination();
        audio.node.connect(dest);
        const keep = audio.ac.createConstantSource();
        keep.offset.value = 0;
        keep.connect(dest);
        keep.start();
        tap = { node: audio.node, dest, keep };
        stream.addTrack(dest.stream.getAudioTracks()[0]);
      } catch {
        tap = null;
      }
    }
    const mr = new MediaRecorder(stream, { mimeType: this.type, videoBitsPerSecond: REC_VIDEO_BPS, audioBitsPerSecond: REC_AUDIO_BPS });
    this.canvasRec = { canvas, ctx, track, mr, tap, w, h, k, src };
    this.width = canvas.width;
    this.height = canvas.height;
    this.scale = k;
    this.audio = Boolean(tap);
    mr.ondataavailable = (event) => {
      if (event.data?.size) this.push(event.data);
    };
    mr.onstop = () => this.finish();
    mr.onerror = (event) => {
      this.error = String(event?.error?.message ?? event?.error ?? "MediaRecorder");
      this.stop("error");
    };
    mr.start(REC_SLICE_MS);
    player.onPaint = () => this.frame();
    this.frame();
  }

  frame() {
    const r = this.canvasRec;
    if (!r || (!this.on && this.frames)) return;
    if (r.mr.state === "paused" && this.on) this.check();
    if (r.mr.state !== "recording") return;
    r.ctx.drawImage(r.src, 0, 0, r.w * r.k, r.h * r.k);
    r.track.requestFrame();
    this.frames++;
    if (this.edges) {
      const shot = this.player.ctx.getImageData(0, 0, r.w, r.h);
      if (this.frames === 1) this.first = shot;
      this.last = shot;
    }
  }

  async startScript(host) {
    host.onRec = (msg) => {
      if (msg.op === "data" && msg.bytes) this.push(new Uint8Array(msg.bytes));
      else if (msg.op === "end") {
        this.frames = msg.frames;
        this.first = msg.first;
        this.last = msg.last;
        this.finish();
      } else if (msg.op === "error") {
        this.error = msg.text || "MediaRecorder";
        this.stop("error");
      }
    };
    try {
      const info = await host.recStart({ mime: this.type, vbps: REC_VIDEO_BPS, abps: REC_AUDIO_BPS, slice: REC_SLICE_MS, longMax: SHOT_LONG_MAX, scaleMax: SHOT_SCALE_MAX, edges: this.edges });
      this.width = info.width;
      this.height = info.height;
      this.scale = info.scale;
      this.audio = Boolean(info.audio);
      this.scriptHost = host;
    } catch (error) {
      host.onRec = null;
      throw error;
    }
  }

  check() {
    if (!this.on) return;
    const p = this.player;
    const hold = !p.running || p.paused || p.host?.halted;
    if (hold !== this.held) {
      const now = performance.now();
      if (hold) this.ranMs += now - this.lastAt;
      else this.lastAt = now;
      this.held = hold;
      const mr = this.canvasRec?.mr;
      if (mr) {
        if (hold && mr.state === "recording") mr.pause();
        else if (!hold && mr.state === "paused") mr.resume();
      }
      this.onPause(hold);
    }
    if (this.elapsedMs >= this.maxMs) this.stop("limit");
  }

  stop(why = "user") {
    if (!this.on) {
      if (this.starting && !this.cancelled) this.cancelled = why;
      return this.ended ?? Promise.resolve();
    }
    if (!this.held) this.ranMs += performance.now() - this.lastAt;
    this.held = true;
    this.on = false;
    this.why = this.why || why;
    clearInterval(this.watch);
    const r = this.canvasRec;
    if (r) {
      if (this.player.onPaint) this.player.onPaint = null;
      setTimeout(() => {
        if (r.mr.state !== "inactive") r.mr.stop();
        else this.finish();
      }, REC_DRAIN_MS);
    } else if (this.scriptHost) {
      this.scriptHost.recStop();
      this.scriptTimer = setTimeout(() => this.finish(), 5000);
    } else this.finish();
    return this.ended;
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    clearTimeout(this.scriptTimer);
    clearInterval(this.watch);
    this.on = false;
    const r = this.canvasRec;
    if (r?.tap) {
      try {
        r.tap.node.disconnect(r.tap.dest);
        r.tap.keep.stop();
        r.tap.keep.disconnect();
      } catch {}
    }
    for (const track of r?.track ? [r.track] : []) track.stop();
    if (this.scriptHost) this.scriptHost.onRec = null;
    this.chain.then(() => {
      const result = { why: this.why || "user", error: this.error, frames: this.frames, bytes: this.bytes, ms: Math.round(this.ranMs), type: this.type, width: this.width, height: this.height, scale: this.scale, audio: this.audio, first: this.first, last: this.last };
      this.onEnd(result);
      this.endDone?.(result);
    });
  }
}
