// overlay.js — 조작부 효과(ui-fx.js)를 화면에 얹는 층. 12-14 UI 다듬기.
//
// 효과마다 자리(host: 키 · 방향 · 위 막대 단추 · 퀵슬롯 칸 · 진행 막대) 안에 작은 캔버스 두 장을 겹친다:
//   .fxo--color = 색 층(그대로 덮음), .fxo--light = 빛 층(mix-blend-mode: plus-lighter 로 밑그림에 더함).
// 캔버스는 아트 칸 크기(그림 + 여백 m 칸)로 그리고 CSS 로 키운다(image-rendering: pixelated) — 칸 격자가 버튼 그림과 같다.
// 그릴 것이 있을 때만 rAF 한 고리가 돌고, 효과 칸은 30fps 프레임이 바뀔 때만 다시 그린다(같은 프레임이면 캔버스를 건드리지 않음).
// 입력(pad.commit · player.keyDown)은 건드리지 않고, 누름 순간에는 시작 시각만 적는다.
import { FxBuf } from "./ui-fx.js";

const FX_FPS = 30;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function makeLayer(host, kind) {
  const canvas = document.createElement("canvas");
  canvas.className = `fxo fxo--${kind}`;
  canvas.hidden = true;
  canvas.setAttribute("aria-hidden", "true");
  host.append(canvas);
  return { canvas, ctx: canvas.getContext("2d"), image: null, view: null };
}

function upload(layer, buf, data) {
  const { canvas } = layer;
  if (canvas.width !== buf.w || canvas.height !== buf.h || !layer.image) {
    canvas.width = buf.w;
    canvas.height = buf.h;
    layer.image = layer.ctx.createImageData(buf.w, buf.h);
    layer.view = new Uint32Array(layer.image.data.buffer);
  }
  layer.view.set(data);
  layer.ctx.putImageData(layer.image, 0, 0);
}

export class FxOverlay {
  constructor() {
    this.spots = new Map();
    this.live = new Set();
    this.raf = 0;
    this.now = () => performance.now();
    this.reduced = reducedMotion;
    this.tick = this.tick.bind(this);
  }

  spot(host) {
    let s = this.spots.get(host);
    if (!s) {
      s = { host, buf: new FxBuf(), geo: null, runs: [], still: null, layers: null, shown: false };
      this.spots.set(host, s);
    }
    return s;
  }

  /**
   * 칸 격자 맞춤. host 안에서 그림 왼쪽 위 = (x, y) css px, 아트 칸 1 = k css px, 그림 w × h 칸, 여백 m 칸,
   * translate = 그림 캔버스와 같은 CSS translate(위 막대 단추). 그림을 다시 그릴 때마다 부른다(값이 같으면 그대로).
   */
  frame(host, { x = 0, y = 0, k = 1, w, h, m = 4, translate = "" }) {
    const s = this.spot(host);
    const key = `${x}|${y}|${k}|${w}|${h}|${m}|${translate}`;
    if (s.geo?.key === key) return;
    s.geo = { key, x, y, k, w, h, m, translate };
    if (s.buf.w !== w + 2 * m || s.buf.h !== h + 2 * m) s.buf.resize(w + 2 * m, h + 2 * m);
    if (s.layers) this.place(s);
    if (s.still) this.paint(s, this.now());
  }

  /** 자리 크기가 그려지는 동안 바뀌는 곳(진행 막대): fit() 이 매 프레임 그리기 전에 frame() 을 다시 부른다. */
  fit(host, fn) {
    const s = this.spot(host);
    s.fit = fn;
    fn();
  }

  place(s) {
    const g = s.geo;
    for (const layer of Object.values(s.layers)) {
      const st = layer.canvas.style;
      st.left = `${g.x - g.m * g.k}px`;
      st.top = `${g.y - g.m * g.k}px`;
      st.width = `${(g.w + 2 * g.m) * g.k}px`;
      st.height = `${(g.h + 2 * g.m) * g.k}px`;
      st.translate = g.translate;
    }
  }

  /** 시간 효과 하나: draw(buf, t초) — 원점 origin(그림 칸)에 놓고 그린다. delay 초 뒤 시작, dur 초에 끝(draw 가 false 면 그때 끝). */
  play(host, dur, draw, origin = [0, 0], delay = 0) {
    if (this.reduced()) return false;
    const s = this.spot(host);
    if (!s.geo) return false;
    s.runs.push({ start: this.now() + delay * 1000, dur, draw, origin });
    this.live.add(s);
    if (!this.raf && typeof requestAnimationFrame === "function") this.raf = requestAnimationFrame(this.tick);
    return true;
  }

  /** 멈춘 효과(스틱 호 빛처럼 상태에 따라 그대로 있는 것): draw(buf) 또는 null(지움). 바로 다시 그린다. */
  still(host, draw, origin = [0, 0]) {
    const s = this.spot(host);
    if (!draw && !s.still) return;
    s.still = draw ? { draw, origin } : null;
    if (!s.geo) return;
    if (draw) this.live.add(s);
    this.paint(s, this.now());
  }

  /** 하던 시간 효과를 모두 지움(자리 그림이 통째로 바뀔 때). */
  cancel(host) {
    const s = this.spots.get(host);
    if (!s || !s.runs.length) return;
    s.runs = [];
    this.paint(s, this.now());
  }

  // 효과 시각 = 30fps 프레임(pixelfx 효과의 fps, 시안 프레임 그대로). 같은 프레임이면 다시 그리지 않는다(tick).
  stamp(s, now) {
    let out = "";
    for (const run of s.runs) out += `${Math.floor(((now - run.start) * FX_FPS) / 1000)},`;
    return out;
  }

  paint(s, now) {
    const { buf, geo } = s;
    buf.clear();
    s.drawn = this.stamp(s, now);
    if (s.still) s.still.draw(buf.place(s.still.origin[0] + geo.m, s.still.origin[1] + geo.m));
    s.runs = s.runs.filter((run) => {
      const t = Math.floor(((now - run.start) * FX_FPS) / 1000) / FX_FPS;
      if (t < 0) return true;
      if (t >= run.dur) return false;
      return run.draw(buf.place(run.origin[0] + geo.m, run.origin[1] + geo.m), t) !== false;
    });
    const show = buf.inked || buf.lit;
    if (show && !s.layers) {
      s.layers = { color: makeLayer(s.host, "color"), light: makeLayer(s.host, "light") };
      this.place(s);
    }
    if (s.layers) {
      if (buf.inked) upload(s.layers.color, buf, buf.colorPx);
      if (buf.lit) upload(s.layers.light, buf, buf.lightPx);
      if (s.layers.color.canvas.hidden === buf.inked) s.layers.color.canvas.hidden = !buf.inked;
      if (s.layers.light.canvas.hidden === buf.lit) s.layers.light.canvas.hidden = !buf.lit;
    }
    if (!s.runs.length && !s.still) this.live.delete(s);
  }

  tick() {
    this.raf = 0;
    const now = this.now();
    for (const s of this.live) {
      if (!s.host.isConnected) {
        this.live.delete(s);
        this.spots.delete(s.host);
        continue;
      }
      if (!s.runs.length || this.stamp(s, now) === s.drawn) continue;
      s.fit?.();
      this.paint(s, now);
    }
    for (const s of this.live) if (s.runs.length) {
      this.raf = requestAnimationFrame(this.tick);
      break;
    }
  }

  /** 지금 시각으로 바로 한 번 그린다(시험 캡처: now 를 고정한 뒤 부름). */
  flush() {
    const now = this.now();
    for (const s of this.live) if (s.host.isConnected) this.paint(s, now);
  }
}
