// ui-fx.js — webGBA 조작부 효과(의존 없음, ES 모듈). 12-14 UI 다듬기 시안 그대로.
//
// pixelfx(C:/workspace/pixelfx) src/fx/webgba-ui 의 네 효과를 앱에서 매 프레임 그릴 수 있게 옮김:
//   tap-ripple(ring: false = 면 빛만, 세이브 완료만 고리 한 번) · release-glint · bar-shine · stick-ga(rings: false = 호 빛만).
// 그리는 자리 = FxBuf(아트 칸 격자, 색 층 + 빛 층). 색 층은 그대로 덮고, 빛 층은 밑그림에 더한다(overlay.js 가 plus-lighter 로 합성).
// 원본의 painter 규칙(칸 = 원점 + floor(x), 빛 = 채널마다 더해 255에서 자름, glow = 가운데 k 에서 반지름 r 로 (1-d)^2)을 그대로 따른다.
// pixelfx 는 MIT(Copyright (c) 2026 Hugo Duprez 의 Sprite Fusion 효과를 따른 부분 포함) — THIRD_PARTY_NOTICES 참고.

export const seg = (t, t0, t1) => Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
export const ease = {
  inQuad: (t) => t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
};

/** '#rrggbb' → ImageData 순서(R 가 낮은 바이트) 32비트 색, 불투명. */
export function packColor(hex) {
  const v = parseInt(String(hex).slice(1, 7), 16);
  return ((255 << 24) | ((v & 255) << 16) | (v & 0xff00) | ((v >>> 16) & 255)) >>> 0;
}
export const WHITE = packColor('#ffffff');

/** 아트 칸 격자 한 장: color(불투명 칸) + light(더할 빛). place(x, y) = 효과 원점(정수 칸). */
export class FxBuf {
  constructor(w = 1, h = 1) { this.resize(w, h); }
  resize(w, h) {
    this.w = Math.max(1, w | 0); this.h = Math.max(1, h | 0);
    this.colorPx = new Uint32Array(this.w * this.h);
    this.lightPx = new Uint32Array(this.w * this.h);
    this.tx = 0; this.ty = 0; this.inked = false; this.lit = false;
    return this;
  }
  clear() {
    if (this.inked) this.colorPx.fill(0);
    if (this.lit) this.lightPx.fill(0);
    this.inked = false; this.lit = false;
    return this;
  }
  place(x, y) { this.tx = Math.round(x); this.ty = Math.round(y); return this; }
  dot(x, y, c) {
    const sx = this.tx + Math.floor(x), sy = this.ty + Math.floor(y);
    if (sx < 0 || sy < 0 || sx >= this.w || sy >= this.h) return;
    this.colorPx[sy * this.w + sx] = c; this.inked = true;
  }
  add(sx, sy, c, k) {
    if (k <= 0.004 || sx < 0 || sy < 0 || sx >= this.w || sy >= this.h) return;
    const i = sy * this.w + sx, d = this.lightPx[i];
    const r = Math.min(255, (d & 255) + (c & 255) * k) | 0;
    const g = Math.min(255, ((d >>> 8) & 255) + ((c >>> 8) & 255) * k) | 0;
    const b = Math.min(255, ((d >>> 16) & 255) + ((c >>> 16) & 255) * k) | 0;
    this.lightPx[i] = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0; this.lit = true;
  }
  light(x, y, c, k = 1) { this.add(this.tx + Math.floor(x), this.ty + Math.floor(y), c, k); }
  /** 둥근 빛: 가운데 k, 반지름 r 에서 0. (x, y) 는 원점 기준 실수 좌표. */
  glow(x, y, r, c, k = 0.5) {
    if (r < 1 || k <= 0.004) return;
    const cx = this.tx + x, cy = this.ty + y;
    for (let sy = Math.floor(cy - r); sy <= Math.ceil(cy + r); sy++) {
      const dy = (sy + 0.5 - cy) / r;
      for (let sx = Math.floor(cx - r); sx <= Math.ceil(cx + r); sx++) {
        const dx = (sx + 0.5 - cx) / r, d = dx * dx + dy * dy;
        if (d >= 1) continue;
        const f = 1 - Math.sqrt(d);
        this.add(sx, sy, c, f * f * k);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 면 모양(pixelfx webgba-ui/_lib.js face · faceEdge · rimPath 그대로)
// ---------------------------------------------------------------------------
function rimPath(x0, y0, x1, y1) {
  const pts = [];
  for (let x = x0; x < x1; x++) pts.push([x, y0]);
  for (let y = y0; y < y1; y++) pts.push([x1, y]);
  for (let x = x1; x > x0; x--) pts.push([x, y1]);
  for (let y = y1; y > y0; y--) pts.push([x0, y]);
  return pts;
}

const faces = new Map();
/** { box: [hw, hh] } = 모서리 2칸 깎은 상자, 아니면 { radius } = 원. 같은 모양은 같은 객체(테두리 길 캐시). */
export function faceOf(o) {
  const key = o.box ? `b${o.box[0]},${o.box[1]}` : `r${o.radius ?? 9.5}`;
  let f = faces.get(key);
  if (f) return f;
  if (!o.box) {
    const r = o.radius ?? 9.5;
    f = {
      box: false, hw: r, hh: r,
      edge: (a, g = 0) => [Math.cos(a) * (r + g), Math.sin(a) * (r + g)],
      inside: (x, y) => (x + 0.5) ** 2 + (y + 0.5) ** 2 <= (r - 0.5) ** 2,
    };
  } else {
    const [hw, hh] = o.box;
    f = {
      box: true, hw, hh,
      edge: (a, g = 0) => { const c = Math.cos(a), s = Math.sin(a), k = Math.min((hw + g) / Math.max(1e-6, Math.abs(c)), (hh + g) / Math.max(1e-6, Math.abs(s))); return [c * k, s * k]; },
      inside: (x, y) => {
        if (!(x >= -hw && x < hw && y >= -hh && y < hh)) return false;
        const cx = Math.min(x - Math.ceil(-hw), Math.floor(hw - 1e-9) - x), cy = Math.min(y - Math.ceil(-hh), Math.floor(hh - 1e-9) - y);
        return cx + cy >= 2;
      },
      rim: (g) => {
        const x0 = Math.round(-hw - g), x1 = Math.round(hw - 1 + g), y0 = Math.round(-hh - g), y1 = Math.round(hh - 1 + g);
        return rimPath(x0, y0, x1, y1).filter(([x, y]) => !((x === x0 || x === x1) && (y === y0 || y === y1)));
      },
    };
  }
  const W = Math.ceil(f.hw) + 1, H = Math.ceil(f.hh) + 1, pts = [];
  for (let y = -H; y <= H; y++) for (let x = -W; x <= W; x++) {
    if (!f.inside(x, y)) continue;
    if (!f.inside(x + 1, y) || !f.inside(x - 1, y) || !f.inside(x, y + 1) || !f.inside(x, y - 1)) pts.push([x, y, Math.atan2(y + 0.5 - (f.box ? 0.5 : 0), x + 0.5 - (f.box ? 0.5 : 0))]);
  }
  f.edgePts = pts.sort((a, b) => a[2] - b[2]);
  f.edgeStart = Math.max(0, f.edgePts.findIndex((q) => q[2] >= -2.36));
  faces.set(key, f);
  return f;
}

// ---------------------------------------------------------------------------
// 효과. 색 c = { face: ab(A · B 면), tint: abHi(밝은 줄) } packColor 값. t = 시작 뒤 초.
// ---------------------------------------------------------------------------
// 그릴 것이 남은 시간(초): 고리 있는 탭 0.3 · 면 빛만 0.15 · 반짝임 0.3(원본 0.35, 0.3 뒤로는 그리는 칸 없음)
export const TAP_TIME = 0.3;
export const TAP_LIGHT_TIME = 0.15;
export const GLINT_TIME = 0.3;

/** tap-ripple: 누르는 순간 면이 잠깐 밝아짐(0.15초). ring = 바깥 고리 한 번(세이브 완료만, reach 칸까지 퍼짐). */
export function tapRipple(p, t, f, c, { ring = false, reach = 2 } = {}) {
  const W = Math.ceil(f.hw), H = Math.ceil(f.hh);
  if (t < 0.15) {
    const k = 0.32 * (1 - t / 0.15);
    for (let y = -H; y <= H; y++) for (let x = -W; x <= W; x++) if (f.inside(x, y)) p.light(x, y, c.tint, k);
  }
  const u = seg(t, 0, 0.26);
  if (ring && f.box && u > 0 && u < 1) {
    const g = 1 + Math.round(reach * ease.outCubic(u)), col = u < 0.55 ? c.tint : c.face;
    for (const [x, y] of f.rim(g)) p.dot(x, y, col);
  }
}

/** release-glint: 뗄 때 면 가장자리를 왼쪽 위에서 한 바퀴 도는 흰 반짝임 + 모서리 작은 십자. */
export function releaseGlint(p, t, f, c) {
  const u = seg(t, 0, 0.24);
  if (u > 0 && u < 1) {
    const rim = f.edgePts, n = rim.length, head = Math.floor((f.edgeStart + ease.outCubic(u) * n) % n);
    for (let i = 0; i < 6; i++) { const [x, y] = rim[(head - i + n) % n]; p.dot(x, y, i === 0 ? WHITE : c.tint); }
  }
  const g = seg(t, 0.06, 0.3);
  if (g > 0 && g < 1) {
    const [ex, ey] = f.edge(-2.36, 1), x = Math.round(ex), y = Math.round(ey), arm = Math.round(1.6 * Math.sin(Math.PI * g));
    p.dot(x, y, WHITE);
    for (let k = 1; k <= arm; k++) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) p.dot(x + dx * k, y + dy * k, c.tint);
  }
}

/**
 * bar-shine: 채워진 부분(w 칸) 위로 빛 띠가 되풀이해 지나가고, 채우는 동안 끝 칸이 밝음, 다 차면(full = 다 찬 뒤 초) 한 번 번쩍.
 * 원점 = 막대 왼쪽 위. t = 막대가 뜬 뒤 초.
 */
export function barShine(p, t, w, h, c, full = -1) {
  if (w <= 0) return;
  const bx = ((t * 0.9) % 1) * (w + 16) - 8;
  for (let x = 0; x < w; x++) {
    const d = Math.abs(x - bx);
    if (d < 4) for (let y = 0; y < h; y++) p.light(x, y, WHITE, 0.3 * (1 - d / 4));
  }
  if (full < 0) for (let y = 0; y < h; y++) { p.light(w - 1, y, c.tint, 0.55); p.light(w - 2, y, c.tint, 0.25); }
  const f = full < 0 ? 0 : seg(full, 0, 0.2);
  if (full >= 0 && f < 1) for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) p.light(x, y, c.tint, 0.45 * (1 - f));
}

/**
 * stick-ga(rings: false): 기울인 쪽 받침 테두리(지금 파란 호 자리)에 은은한 빛. (kx, ky) = 손잡이 기울기(-1..1, 길이 = 세기).
 * 원점 = 받침 가운데 칸, rim = 빛이 닿는 반지름(칸).
 */
export function stickArc(p, kx, ky, c, rim = 17) {
  const m = Math.min(1, Math.hypot(kx, ky));
  if (m <= 0.3) return;
  const a0 = Math.atan2(ky, kx);
  for (let i = -10; i <= 10; i++) {
    const a = a0 + (i / 10) * 0.7, w = 1 - Math.abs(i) / 11;
    p.light(Math.round(Math.cos(a) * rim), Math.round(Math.sin(a) * rim), c.face, 0.55 * w * m);
  }
  p.glow(Math.cos(a0) * rim + 0.5, Math.sin(a0) * rim + 0.5, 4, c.tint, 0.35 * m);
}

/** 스틱을 놓으면 손잡이가 가운데로 미끄러져 돌아옴(0.09초): 남은 비율 1 → 0. */
export const STICK_BACK = 0.09;
export const stickBack = (t) => 1 - ease.inQuad(Math.min(1, Math.max(0, t) / STICK_BACK));
