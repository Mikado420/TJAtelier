// アトリエ スキンのプレイ画面。位置と大きさは TNDE と同じ（1280×720 の座標で描いて 1.5 倍）、絵はすべて図形で描く
import { atelierBgName, bgPhase } from '../ui/atelierBg';
import { DAN_FRAME, plateDan, plateStyle, plateTitleColors } from '../ui/atelierPlate';
import { CLEAR_LINE, type Game } from '../engine/game';
import { END_FADE, END_FADE_AT, END_KINDS, LANE_X, T_MEASURE, TH, TJX, TW, type OppPanel, type PlayFrame, type PlayMods, type SkinNeed } from './frame';
import { jposRange, plainScroll, VisibleIndex } from './visible';
import type { Course, Note } from '../chart/types';

const K = 1.5;
const LANE_X0 = 333;
const NOTE_Y = 257;
const LABEL_Y = 339;
/** レーンの右端（オンライン対戦の相手の段は縮めて描くので、右へ伸ばす） */
let LANE_R = 1285;
/** オンライン対戦の相手のパネルの幅（段の中の座標。レーンの左の端まで） */
const OPP_PANEL_W = 333;
const CREAM = '#f4efdd';
const INK = '#141414';
const COL = { don: '#f2472a', ka: '#4ec3c6', roll: '#f6b400', balloon: '#f97902', balloonBody: '#f85201' };
const COURSE: Record<string, [string, string, string]> = {
  Easy: ['かんたん', '#ff8a4c', '#d4532c'],
  Normal: ['ふつう', '#9ad84a', '#5f9a2a'],
  Hard: ['むずかしい', '#2cc4b4', '#17867c'],
  Oni: ['おに', '#f0479a', '#b02a6c'],
  Edit: ['うら', '#9a6af0', '#5e35b8'],
};
const MOD_SPEEDS = [0.5, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2, 2.1, 2.2, 2.3, 2.4, 2.5, 3, 3.5, 4];
const FONT = `'Atelier ACS', 'Makinas 4 Flat', sans-serif`;

// ---------- 縁どり（色・太さ・内側の仕切り。CSS の --at-edge / --at-ew / --at-inner と同じ） ----------

const EDGE = { c: '#0b2a33', w: 0.5, inner: 1, dirty: true, key: '' };
/** 縁の値は html・body の class か style が変わったときだけ読み直す（毎回 getComputedStyle を呼ぶと、スタイルの計算し直しが起きて重い） */
let edgeWatch: MutationObserver | null = null;
function edge() {
  if (!edgeWatch && typeof MutationObserver !== 'undefined') {
    edgeWatch = new MutationObserver(() => { EDGE.dirty = true; });
    const opt = { attributes: true, attributeFilter: ['class', 'style'] };
    edgeWatch.observe(document.documentElement, opt);
    edgeWatch.observe(document.body, opt);
  }
  if (EDGE.dirty) {
    EDGE.dirty = false;
    const cs = getComputedStyle(document.body);
    EDGE.c = cs.getPropertyValue('--at-edge').trim() || '#000';
    const w = parseFloat(cs.getPropertyValue('--at-ew'));
    EDGE.w = Number.isFinite(w) ? w : 1;
    const i = parseFloat(cs.getPropertyValue('--at-inner'));
    EDGE.inner = Number.isFinite(i) ? i : 1;
    EDGE.key = `${EDGE.c},${EDGE.w},${EDGE.inner}`;
  }
  return EDGE;
}

// ---------- まとめた絵（動かない部分やよく出る形を 1 度だけ描いておき、毎フレームは貼るだけにする） ----------

type Box = [number, number, number, number];
type Baked = { cv: HTMLCanvasElement; px: number; py: number; t: number };
const baked = new Map<string, Baked>();
let bakedPx = 0;
let bakeTick = 0;
/** まとめた絵の画素の合計の上限（iPhone は canvas の合計に上限がある）。画面の細かさに合わせて決め、超えたら古い順に手放す */
let budget = 8e6;
function freeBaked(k: string, e: Baked) {
  bakedPx -= e.cv.width * e.cv.height;
  e.cv.width = e.cv.height = 0;
  baked.delete(k);
}
function trimBaked() {
  if (bakedPx <= budget) return;
  const old = [...baked.entries()].sort((a, b) => a[1].t - b[1].t);
  for (const [k, e] of old) {
    if (bakedPx <= budget * 0.75) break;
    freeBaked(k, e);
  }
}
/** まとめた絵を全部手放す（字や絵が読み込めたとき・スキンを切り替えたとき） */
export function dropAtelierCaches() {
  for (const [k, e] of baked) freeBaked(k, e);
  bakedPx = 0;
  for (const s of splash.values()) s.cv.width = s.cv.height = 0;
  splash.clear();
  digitW.clear();
  for (const o of rasters.values()) o.width = o.height = 0;
  rasters.clear();
}

/**
 * paint で (ox, oy) を原点にして描く絵を、画面の画素に合わせて 1 枚にしておき、次からは貼るだけにする。
 * 画素より細かいずれも同じにして描くので、貼った結果はそのまま描いたときと同じ見た目になる。
 * snap: 動く物は画素より細かいずれを 1/snap 画素にまとめる（作る絵の数を抑える。0 なら 1/64 画素）
 * box: 原点からの描く範囲 [x0, y0, x1, y1]。回転・傾きがあるときや絵が作れないときは、そのまま描く
 */
function bake(c: CanvasRenderingContext2D, key: string, ox: number, oy: number, box: Box | (() => Box), paint: (g: CanvasRenderingContext2D) => void, snap = 0) {
  const m = c.getTransform();
  const direct = () => {
    c.save();
    c.translate(ox, oy);
    paint(c);
    c.restore();
  };
  if (m.b !== 0 || m.c !== 0 || !(m.a > 0) || !(m.d > 0)) return direct();
  budget = Math.max(3e6, 1.8e6 * m.a * m.d);
  const q = snap || 64;
  const dx = m.a * ox + m.e, dy = m.d * oy + m.f;
  let X = Math.floor(dx), Y = Math.floor(dy);
  let fx = Math.round((dx - X) * q) / q, fy = Math.round((dy - Y) * q) / q;
  if (fx >= 1) { X++; fx = 0; }
  if (fy >= 1) { Y++; fy = 0; }
  const k = `${key}|${m.a.toFixed(4)},${m.d.toFixed(4)}|${fx},${fy}`;
  let e = baked.get(k);
  if (!e) {
    const [x0, y0, x1, y1] = typeof box === 'function' ? box() : box;
    const px = Math.floor(x0 * m.a + fx) - 1, py = Math.floor(y0 * m.d + fy) - 1;
    const W = Math.ceil(x1 * m.a + fx) + 1 - px, H = Math.ceil(y1 * m.d + fy) + 1 - py;
    if (!(W > 0 && H > 0) || W * H > budget / 4) return direct();
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const g = cv.getContext('2d');
    if (!g) { cv.width = cv.height = 0; return direct(); }
    g.setTransform(m.a, 0, 0, m.d, fx - px, fy - py);
    paint(g);
    e = { cv, px, py, t: 0 };
    baked.set(k, e);
    bakedPx += W * H;
  }
  e.t = ++bakeTick;
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(e.cv, X + e.px, Y + e.py);
  c.restore();
  if (bakedPx > budget) trimBaked();
}

// ---------- 絵（背景・太鼓）と字 ----------

const pics = new Map<string, HTMLImageElement>();
function pic(name: string) {
  let im = pics.get(name);
  if (!im) {
    im = new Image();
    im.src = new URL(`skins/atelier/${name}`, document.baseURI).href;
    pics.set(name, im);
  }
  return im.complete && im.naturalWidth > 0 ? im : null;
}
/** 絵（SVG・背景）は描くたびに縮めると重いので、今の細かさで 1 度だけ絵にしておく */
const rasters = new Map<string, HTMLCanvasElement>();
function raster(c: CanvasRenderingContext2D, name: string, w: number, h: number) {
  const im = pic(name);
  if (!im) return null;
  const m = c.getTransform();
  const q = Math.max(0.25, Math.min(4, Math.hypot(m.a, m.b)));
  const W = Math.ceil(w * q), H = Math.ceil(h * q);
  const key = `${name}|${W}x${H}`;
  let cv = rasters.get(key);
  if (!cv) {
    for (const [k, o] of rasters) if (k.startsWith(`${name}|`)) { o.width = o.height = 0; rasters.delete(k); }
    cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    cv.getContext('2d')?.drawImage(im, 0, 0, W, H);
    rasters.set(key, cv);
  }
  return cv;
}
/** 絵と、その左右反転を横に並べた 1 枚（幅は w の 2 倍）。動く背景に使う */
function rasterTile(c: CanvasRenderingContext2D, name: string, w: number, h: number) {
  const im = pic(name);
  if (!im) return null;
  const m = c.getTransform();
  const q = Math.max(0.25, Math.min(4, Math.hypot(m.a, m.b)));
  const W = Math.ceil(w * q), H = Math.ceil(h * q);
  const key = `tile:${name}|${W}x${H}`;
  let cv = rasters.get(key);
  if (!cv) {
    for (const [k, o] of rasters) if (k.startsWith(`tile:${name}|`)) { o.width = o.height = 0; rasters.delete(k); }
    cv = document.createElement('canvas');
    cv.width = W * 2;
    cv.height = H;
    const g = cv.getContext('2d');
    g?.drawImage(im, 0, 0, W, H);
    g?.setTransform(-1, 0, 0, 1, W * 2, 0);
    g?.drawImage(im, 0, 0, W, H);
    rasters.set(key, cv);
  }
  return cv;
}
let fontsAsked = false;
function loadFonts() {
  if (fontsAsked) return;
  fontsAsked = true;
  try {
    // 字が読み込めたら、それまでの字で作ったまとめた絵を作り直す
    document.fonts.addEventListener('loadingdone', () => dropAtelierCaches());
    const ff = new FontFace('Atelier ACS', `url(${new URL('fonts/ACSFONT00000001-At.otf', document.baseURI).href})`, { unicodeRange: 'U+2B,U+2D-3A,U+41-5A,U+61-7A' });
    document.fonts.add(ff);
    void ff.load().then(() => dropAtelierCaches(), () => {});
    void document.fonts.load(`20px 'Makinas 4 Flat'`).then(() => dropAtelierCaches(), () => {});
  } catch { /* 字が無くても描ける */ }
}
/** アトリエの絵を先に読み込む */
export function preloadAtelier() {
  loadFonts();
  pic(atelierBgName());
  pic('drum.svg');
}

/**
 * 字を書く（英数字は ACS、ほかは Makinas。アトリエでは太らせた版になる: main.ts の useMakinas）。
 * edge = 外側の縁（色・太さ）
 */
/** 数字の幅（字の大きさごとに、0〜9 で一番広い幅） */
const digitW = new Map<string, number>();
const HAS_DIGIT = /[0-9]/;
const IS_DIGIT = /^[0-9]$/;
/** 字の幅。数字は 1 字ずつ同じ幅（1 だけ細いので、値が変わるたびに字がずれてちらつかないように） */
function textW(c: CanvasRenderingContext2D, s: string) {
  if (!HAS_DIGIT.test(s)) return c.measureText(s).width;
  let dw = digitW.get(c.font);
  if (dw === undefined) {
    dw = 0;
    for (let d = 0; d <= 9; d++) dw = Math.max(dw, c.measureText(String(d)).width);
    digitW.set(c.font, dw);
  }
  let w = 0;
  for (const ch of s) w += IS_DIGIT.test(ch) ? dw : c.measureText(ch).width;
  return w;
}
function text(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, fill: string | CanvasGradient, align: 'left' | 'center' | 'right' = 'center', edge?: [string, number], maxW = Infinity) {
  if (!s) return;
  c.save();
  c.font = `${size}px ${FONT}`;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.lineJoin = 'round';
  let w = textW(c, s);
  const kx = w > maxW ? maxW / w : 1;
  w *= kx;
  const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  c.translate(x0, y);
  c.scale(kx, 1);
  // 数字を含むときは 1 字ずつ、数字は決まった幅の真ん中に置く
  const parts: [string, number][] = [];
  if (HAS_DIGIT.test(s)) {
    const dw = digitW.get(c.font) ?? 0;
    let px = 0;
    for (const ch of s) {
      const cw = c.measureText(ch).width;
      const adv = IS_DIGIT.test(ch) ? dw : cw;
      parts.push([ch, px + (adv - cw) / 2]);
      px += adv;
    }
  } else parts.push([s, 0]);
  if (edge) {
    c.strokeStyle = edge[0];
    c.lineWidth = edge[1];
    for (const [ch, px] of parts) c.strokeText(ch, px, 0);
  }
  c.fillStyle = fill;
  for (const [ch, px] of parts) c.fillText(ch, px, 0);
  c.restore();
}
/** text と同じ字を、まとめた絵にして貼る（同じ字を何度も描く所に使う。snap は bake と同じ） */
function textBaked(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, fill: string, align: 'left' | 'center' | 'right' = 'center', edge?: [string, number], maxW = Infinity, snap = 0) {
  if (!s) return;
  const key = `t|${s}|${size}|${fill}|${align}|${edge?.join(',') ?? ''}|${maxW}`;
  const box = (): Box => {
    c.save();
    c.font = `${size}px ${FONT}`;
    const w = Math.min(maxW, textW(c, s));
    c.restore();
    const pad = (edge ? edge[1] : 0) + size * 0.06 + 3;
    const l = align === 'left' ? 0 : align === 'right' ? -w : -w / 2;
    return [l - pad, -size * 0.8 - pad, l + w + pad, size * 0.8 + pad];
  };
  bake(c, key, x, y, box, (g) => text(g, s, 0, 0, size, fill, align, edge, maxW), snap);
}

function oct(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, k: number) {
  c.beginPath();
  c.moveTo(x + k, y);
  c.lineTo(x + w - k, y);
  c.lineTo(x + w, y + k);
  c.lineTo(x + w, y + h - k);
  c.lineTo(x + w - k, y + h);
  c.lineTo(x + k, y + h);
  c.lineTo(x, y + h - k);
  c.lineTo(x, y + k);
  c.closePath();
}
function vgrad(c: CanvasRenderingContext2D, y0: number, y1: number, a: string, b: string) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  return g;
}
function mix(a: string, b: string, t: number) {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const v = [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t));
  return `rgb(${v[0]},${v[1]},${v[2]})`;
}

// ---------- 音符 ----------

function circ(c: CanvasRenderingContext2D, x: number, y: number, big: boolean, col: string) {
  const R = big ? 53 : 35;
  c.beginPath();
  c.arc(x, y, R - 1.5, 0, Math.PI * 2);
  c.fillStyle = CREAM;
  c.fill();
  c.lineWidth = 3;
  c.strokeStyle = INK;
  c.stroke();
  c.beginPath();
  c.arc(x, y, R - 3 - (big ? 9 : 5), 0, Math.PI * 2);
  c.fillStyle = col;
  c.fill();
}
function rollNote(c: CanvasRenderingContext2D, x: number, ex: number, y: number, big: boolean, col: string, headBaked = false) {
  const R = (big ? 53 : 35) - 1.5;
  const r = (big ? 53 : 35) - 3 - (big ? 9 : 5);
  if (ex > x) {
    c.lineWidth = 3;
    c.strokeStyle = INK;
    c.strokeRect(x, y - R, ex - x, R * 2);
    c.beginPath();
    c.arc(ex, y, R, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = CREAM;
    c.fillRect(x, y - R, ex - x, R * 2);
    c.beginPath();
    c.arc(ex, y, R, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = col;
    c.fillRect(x, y - r, ex - x, r * 2);
    c.beginPath();
    c.arc(ex, y, r, 0, Math.PI * 2);
    c.fill();
  }
  if (headBaked) circBaked(c, x, y, big, col);
  else circ(c, x, y, big, col);
}
/** 音符の丸（形と色ごとにまとめた絵を貼る。動くので 1/4 画素にまとめる） */
function circBaked(c: CanvasRenderingContext2D, x: number, y: number, big: boolean, col: string, snap = 4) {
  const R = (big ? 53 : 35) + 1;
  bake(c, `n|${big ? 1 : 0}|${col}`, x, y, [-R, -R, R, R], (g) => circ(g, 0, 0, big, col), snap);
}
function balloonBaked(c: CanvasRenderingContext2D, x: number, y: number) {
  bake(c, 'balloon', x, y, [-38, -38, 142, 38], (g) => balloonNote(g, 0, 0), 4);
}
function balloonNote(c: CanvasRenderingContext2D, x: number, y: number) {
  c.lineJoin = 'round';
  c.lineWidth = 3;
  c.strokeStyle = INK;
  c.beginPath();
  c.moveTo(x + 46, y - 13);
  c.lineTo(x + 60, y - 12.5);
  c.bezierCurveTo(x + 80, y - 19, x + 95, y - 27.5, x + 108, y - 28);
  c.ellipse(x + 108, y, 31, 28, 0, -Math.PI / 2, Math.PI / 2);
  c.bezierCurveTo(x + 95, y + 27.5, x + 80, y + 19, x + 60, y + 12.5);
  c.lineTo(x + 46, y + 13);
  c.closePath();
  c.fillStyle = COL.balloonBody;
  c.fill();
  c.stroke();
  c.fillStyle = COL.balloon;
  c.fillRect(x + 30, y - 16, 17, 32);
  c.strokeRect(x + 30, y - 16, 17, 32);
  circ(c, x, y, false, COL.balloon);
}

// ---------- 演奏オプションの印 ----------

/** 印の中の白い形・字の黒い縁の太さ（線の太さ。外に見えるのはこの半分）。どの印もこの太さにそろえる */
const MOD_EDGE = 2;

function modIcon(c: CanvasRenderingContext2D, kind: string, x: number, y: number, S: number, lab = '') {
  const cols: Record<string, [string, string]> = {
    speed: ['#ffd23a', '#e0a000'], doron: ['#4aa8ff', '#1d5fb8'], kima: ['#a46cf0', '#6a3cc0'], deta: ['#e05ad8', '#8a2aa0'], auto: ['#e6f1f4', '#9fbcc4'],
  };
  const E = edge();
  oct(c, x, y, S, S, S * 0.22);
  c.fillStyle = E.c;
  if (E.w > 0) c.fill();
  const i = S * 0.07 * E.w;
  oct(c, x + i, y + i, S - i * 2, S - i * 2, S * 0.18);
  if (kind === 'mirror') {
    const g = c.createLinearGradient(x, 0, x + S, 0);
    g.addColorStop(0, '#69bcbf'); g.addColorStop(0.5, '#69bcbf'); g.addColorStop(0.5, '#f2552a'); g.addColorStop(1, '#f2552a');
    c.fillStyle = g;
  } else c.fillStyle = vgrad(c, y, y + S, cols[kind][0], cols[kind][1]);
  c.fill();
  const cx = x + S / 2, cy = y + S / 2, s = S / 24;
  c.lineJoin = 'round';
  if (kind === 'speed') {
    c.beginPath();
    c.moveTo(x + 3.6 * s, cy);
    c.lineTo(x + 7.92 * s, cy - 4.32 * s);
    c.lineTo(x + 7.92 * s, cy + 4.32 * s);
    c.closePath();
    c.lineWidth = MOD_EDGE * s;
    c.strokeStyle = '#000';
    c.stroke();
    c.fillStyle = '#fff';
    c.fill();
    text(c, lab, x + S - 3 * s, cy, 9.12 * s, '#fff', 'right', ['#000', MOD_EDGE * s], S - 12.4 * s);
  } else if (kind === 'doron') {
    const pts = [[12, 3.8], [14, 10], [20.2, 12], [14, 14], [12, 20.2], [10, 14], [3.8, 12], [10, 10]];
    c.beginPath();
    pts.forEach(([px, py], k) => (k ? c.lineTo(x + px * s, y + py * s) : c.moveTo(x + px * s, y + py * s)));
    c.closePath();
    c.lineWidth = MOD_EDGE * s;
    c.strokeStyle = '#000';
    c.stroke();
    c.fillStyle = '#fff';
    c.fill();
    c.beginPath();
    c.arc(cx, cy, 1.44 * s, 0, Math.PI * 2);
    c.fillStyle = '#000';
    c.fill();
  } else if (kind === 'mirror') {
    const r = 7.44 * s;
    c.save();
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = '#f2552a';
    c.fillRect(cx - r, cy - r, r, r * 2);
    c.fillStyle = '#69bcbf';
    c.fillRect(cx, cy - r, r, r * 2);
    c.restore();
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.lineWidth = 1.44 * s;
    c.strokeStyle = CREAM;
    c.stroke();
    c.beginPath();
    c.arc(cx, cy, 8.28 * s, 0, Math.PI * 2);
    c.lineWidth = 1 * s;
    c.strokeStyle = '#000';
    c.stroke();
    const P = [[6.048, 12], [9.768, 7.392], [9.768, 10.272], [14.232, 10.272], [14.232, 7.392], [17.952, 12], [14.232, 16.608], [14.232, 13.728], [9.768, 13.728], [9.768, 16.608]];
    c.beginPath();
    P.forEach(([px, py], k) => (k ? c.lineTo(x + px * s, y + py * s) : c.moveTo(x + px * s, y + py * s)));
    c.closePath();
    c.fillStyle = '#000';
    c.fill();
  } else if (kind === 'auto') text(c, 'オート', cx, cy, 6.48 * s, '#0c1518', 'center', ['#0c1518', 0.7 * s]);
  else if (kind === 'kima') modDie(c, x, y, s, 12, 12, 12.5, -0.2, DIE_5);
  else {
    modDie(c, x, y, s, 9, 9.5, 9.5, -0.35, DIE_3);
    modDie(c, x, y, s, 15, 14.5, 9.5, 0.25, DIE_4);
  }
}
/** サイコロの目の位置（面の大きさを 1 とした中心からの位置） */
const DIE_3: [number, number][] = [[-0.26, -0.26], [0, 0], [0.26, 0.26]];
const DIE_4: [number, number][] = [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]];
const DIE_5: [number, number][] = [[-0.26, -0.26], [0.26, -0.26], [0, 0], [-0.26, 0.26], [0.26, 0.26]];
/** ランダムの印のサイコロ（白い面に黒い縁と目）。(cx, cy) は 24 を 1 辺とした位置、sz は面の大きさ */
function modDie(c: CanvasRenderingContext2D, x: number, y: number, s: number, cx: number, cy: number, sz: number, rot: number, pips: [number, number][]) {
  const h = (sz / 2) * s;
  const r = sz * 0.22 * s;
  c.save();
  c.translate(x + cx * s, y + cy * s);
  c.rotate(rot);
  c.beginPath();
  c.moveTo(-h + r, -h);
  c.arcTo(h, -h, h, h, r);
  c.arcTo(h, h, -h, h, r);
  c.arcTo(-h, h, -h, -h, r);
  c.arcTo(-h, -h, h, -h, r);
  c.closePath();
  c.lineJoin = 'round';
  c.lineWidth = MOD_EDGE * s;
  c.strokeStyle = '#000';
  c.stroke();
  c.fillStyle = '#fff';
  c.fill();
  c.fillStyle = '#000';
  for (const [px, py] of pips) {
    c.beginPath();
    c.arc(px * sz * s, py * sz * s, sz * 0.1 * s, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}
function modList(m: PlayMods | null | undefined) {
  const list: [string, string][] = [];
  if (!m) return list;
  if (MOD_SPEEDS.some((v) => Math.abs(v - m.speed) < 0.001) && Math.abs(m.speed - 1) > 0.001) list.push(['speed', m.speed.toFixed(1)]);
  if (m.doron) list.push(['doron', '']);
  if (m.mirror) list.push(['mirror', '']);
  if (m.random === 'kimagure') list.push(['kima', '']);
  if (m.random === 'detarame') list.push(['deta', '']);
  if (m.auto) list.push(['auto', '']);
  return list;
}
function drawMods(c: CanvasRenderingContext2D, m: PlayMods | null | undefined) {
  modList(m).forEach(([k, lab], i) => modIcon(c, k, 102 + (i % 3) * 29, 233 + Math.floor(i / 3) * 29, 24, lab));
}
/** オプションの印を横 1 列に描く（リザルト用） */
export function drawModRow(cv: HTMLCanvasElement, m: PlayMods | null | undefined) {
  const list = modList(m);
  const S = 24;
  const gap = 5;
  const w = list.length ? list.length * S + (list.length - 1) * gap : 0;
  // 大きめに描いて、CSS で高さだけ決める（幅は絵の縦横の比のまま）
  const k = 4;
  cv.width = Math.max(1, Math.ceil(w * k));
  cv.height = Math.ceil(S * k);
  cv.classList.toggle('hidden', !list.length);
  const c = cv.getContext('2d');
  if (!c) return;
  c.setTransform(k, 0, 0, k, 0, 0);
  list.forEach(([kind, lab], i) => modIcon(c, kind, i * (S + gap), 0, S, lab));
}

// ---------- 連打数・風船の残り（角切りの札に大きな数。横は判定枠の真ん中、縦は判定の字と重ならない高さ） ----------

function rollPlate(c: CanvasRenderingContext2D, cx: number, cy: number, n: number, pop: number, alpha: number) {
  const E = edge();
  const W = 190;
  const H = 84;
  const x = cx - W / 2;
  const y = cy - H / 2;
  c.save();
  c.globalAlpha = alpha;
  const ew = 3 * E.w;
  oct(c, x, y, W, H, 14);
  c.fillStyle = E.c;
  c.fill();
  oct(c, x + ew, y + ew, W - ew * 2, H - ew * 2, 14 - ew * 0.6);
  c.fillStyle = 'rgba(10,15,22,0.94)';
  c.fill();
  // 叩くたびに数が少しふくらむ（80 ms で戻る）
  c.translate(cx, cy + 2);
  c.scale(1, 1 + 0.25 * pop);
  text(c, String(Math.max(0, Math.floor(n))), 0, 0, 66, '#fff', 'center', [E.c, 8]);
  c.restore();
}
function drawRollPlate(c: CanvasRenderingContext2D, F: PlayFrame, jx: number) {
  const r = F.fx.rollFx;
  if (!r) return;
  const since = F.wall - r.t;
  const pop = Math.max(0, 1 - since / 80);
  if (r.balloon) {
    // 風船: 叩いている風船が判定枠にある間、残りの数を出す
    const { now } = F;
    const on = F.game.states.some((s) => s.note.type === 'balloon' && s.count > 0 && !(s.done && s.count >= (s.note.hits ?? 5)) && now >= s.note.time && now < (s.note.endTime ?? s.note.time));
    if (on && r.count < r.hits) rollPlate(c, jx, 70, r.hits - r.count, pop, 1);
    return;
  }
  // 連打: 最後に叩いてから 2 秒出し、最後の 0.3 秒で消える
  if (since > 2000) return;
  rollPlate(c, jx, 70, r.count, pop, since > 1700 ? (2000 - since) / 300 : 1);
}

// ---------- 曲の終わりの演出（Failed... / Clear / Fullcombo! / Perfect!!）----------
// 重なったひし形の枠が判定枠から回りながら広がり、小さなひし形が飛び散る → 光って角切りの板が開く
// （両はし: 色と点の模様・真ん中: 暗い無地の楕円）→ 字が大きく出て縮んで止まる。色は止まってからもゆっくり動く
// 板が開く瞬間に十字の光が走り、星が舞う（星の数は Clear → Fullcombo! → Perfect!! で増える。Failed... は無し）

type EndLook = { t: string; hue: [number, number]; sat: number; lit: number; dim?: boolean; rainbow?: boolean };
const END_LOOK: Record<string, EndLook> = {
  fail: { t: 'Failed...', hue: [200, 200], sat: 8, lit: 40, dim: true },
  clear: { t: 'Clear', hue: [18, 40], sat: 95, lit: 58 },
  fc: { t: 'Fullcombo!', hue: [38, 52], sat: 100, lit: 56 },
  allgood: { t: 'Perfect!!', hue: [0, 360], sat: 85, lit: 66, rainbow: true },
};
const E_T0 = 186, E_T1 = 326, E_X0 = 333, E_X1 = 1285;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeIO = (x: number) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeBack = (x: number) => { x = clamp01(x); const k = 1.5; return 1 + (k + 1) * Math.pow(x - 1, 3) + k * Math.pow(x - 1, 2); };
const hsl = (h: number, s: number, l: number, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
function endHue(L: EndLook, u: number, t: number) {
  const [a, b] = L.hue;
  if (L.rainbow) return (a + u * 300 + t * 60) % 360;
  return a + (b - a) * (0.5 + 0.5 * Math.sin(u * 3 + t * 1.5));
}
function endGrad(c: CanvasRenderingContext2D, L: EndLook, x0: number, x1: number, t: number, alpha = 1, lit = L.lit, sat = L.sat) {
  const g = c.createLinearGradient(x0, 0, x1, 0);
  for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, hsl(endHue(L, i / 6, t), sat, lit, alpha));
  return g;
}
function diaPath(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  c.beginPath();
  c.moveTo(x, y - h);
  c.lineTo(x + w, y);
  c.lineTo(x, y + h);
  c.lineTo(x - w, y);
  c.closePath();
}
let endTiles: { dot: HTMLCanvasElement } | null = null;
function endPats(c: CanvasRenderingContext2D) {
  if (!endTiles) {
    const dot = document.createElement('canvas');
    dot.width = dot.height = 14;
    const g = dot.getContext('2d')!;
    g.fillStyle = 'rgba(255,255,255,0.22)';
    diaPath(g, 7, 7, 4, 4);
    g.fill();
    endTiles = { dot };
  }
  return { dot: c.createPattern(endTiles.dot, 'repeat') };
}
function endGem(c: CanvasRenderingContext2D, x: number, y: number, s: number, a: number, L: EndLook, t: number) {
  if (a <= 0) return;
  c.save();
  const col = L.dim ? '#9aa3a8' : hsl(endHue(L, 0.3, t), L.rainbow ? 90 : 100, 60);
  for (let k = 3; k >= 0; k--) {
    c.save();
    c.globalAlpha = a * (1 - k * 0.22);
    diaPath(c, x + k * 4, y - k * 3, s * (1 + k * 0.18), s * 0.62 * (1 + k * 0.18));
    c.strokeStyle = col;
    c.lineWidth = 2.5;
    c.stroke();
    c.restore();
  }
  c.globalAlpha = a;
  const g = c.createLinearGradient(x - s, y - s, x + s, y + s);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.5, col);
  g.addColorStop(1, 'rgba(0,0,0,0.3)');
  diaPath(c, x, y, s * 0.6, s * 0.37);
  c.fillStyle = g;
  c.fill();
  c.restore();
}
/** 十字の星（まわりがぼんやり光る） */
function endStar(c: CanvasRenderingContext2D, x: number, y: number, s: number, col: string, a: number) {
  if (a <= 0 || s <= 0) return;
  c.save();
  c.globalAlpha = a;
  c.translate(x, y);
  c.globalCompositeOperation = 'lighter';
  const g = c.createRadialGradient(0, 0, 0, 0, 0, s * 1.6);
  g.addColorStop(0, col);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.beginPath();
  c.arc(0, 0, s * 1.6, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#fff';
  c.beginPath();
  c.moveTo(0, -s);
  c.quadraticCurveTo(0, 0, s * 0.22, 0);
  c.quadraticCurveTo(0, 0, 0, s);
  c.quadraticCurveTo(0, 0, -s * 0.22, 0);
  c.quadraticCurveTo(0, 0, 0, -s);
  c.moveTo(-s * 0.7, 0);
  c.quadraticCurveTo(0, 0, 0, s * 0.16);
  c.quadraticCurveTo(0, 0, s * 0.7, 0);
  c.quadraticCurveTo(0, 0, 0, -s * 0.16);
  c.quadraticCurveTo(0, 0, -s * 0.7, 0);
  c.fill();
  c.restore();
}
const endRnd = (i: number) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
/** 舞う星の数（Failed... は無し、Clear → Fullcombo! → Perfect!! で増える） */
const END_STARS: Record<string, number> = { fail: 0, clear: 14, fc: 26, allgood: 40 };
function drawEndAt(c: CanvasRenderingContext2D, F: PlayFrame, jx: number) {
  const e = F.end;
  if (!e) return;
  const L = END_LOOK[e.kind];
  if (!L) return;
  const t = (F.wall - e.t) / 1000;
  if (t < 0) return;
  const LY = NOTE_Y;
  const TX = (E_X0 + E_X1) / 2;
  c.save();
  c.beginPath();
  c.rect(E_X0, E_T0 - 2, E_X1 - E_X0, E_T1 - E_T0 + 4);
  c.clip();
  // レーンを少し暗くする
  c.globalAlpha = 0.4 * easeOut(t / 0.3);
  c.fillStyle = '#000';
  c.fillRect(E_X0, E_T0, E_X1 - E_X0, E_T1 - E_T0);
  c.globalAlpha = 1;
  // 重なったひし形の枠
  const cx = jx + (TX - jx) * easeIO(t / 0.5);
  for (let k = 0; k < 5; k++) {
    const a = 1 - clamp01((t - 0.35 - k * 0.04) / 0.35);
    if (a <= 0) continue;
    const q = easeOut((t - k * 0.05) / 0.5);
    const sz = 40 + q * (520 + k * 40);
    c.save();
    c.translate(cx, LY);
    c.rotate((1 - q) * 0.6 * (k % 2 ? 1 : -1));
    diaPath(c, 0, 0, sz, sz * 0.42);
    c.lineWidth = 3 + (5 - k);
    c.strokeStyle = L.dim ? 'rgba(160,170,175,0.6)' : hsl(endHue(L, k / 5, t), 100, 62, 0.85);
    c.globalAlpha = a;
    c.stroke();
    c.restore();
  }
  // 飛び散るひし形
  const tt = t - 0.2;
  if (tt > 0 && tt < 0.7) {
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      const r = tt * 820 * (0.7 + (i % 4) / 8);
      endGem(c, TX + Math.cos(ang) * r, LY + Math.sin(ang) * r * 0.3, 10 * (1 - tt / 0.7) + 2, 1 - tt / 0.7, L, t);
    }
  }
  c.restore();
  // 光る
  const fl = 1 - clamp01((t - 0.3) / 0.3);
  if (t >= 0.3 && fl > 0) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = fl * (L.dim ? 0.15 : 0.8);
    const g = c.createRadialGradient(TX, LY, 0, TX, LY, 700);
    g.addColorStop(0, '#fff');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, E_T0 - 150, 1280, E_T1 - E_T0 + 300);
    c.restore();
  }
  // 角切りの板
  const open = easeBack((t - 0.35) / 0.35);
  if (open > 0) {
    const P = endPats(c);
    c.save();
    c.beginPath();
    c.rect(E_X0, E_T0 - 2, E_X1 - E_X0, E_T1 - E_T0 + 4);
    c.clip();
    const w = (E_X1 - E_X0 - 30) * open;
    const px = TX - w / 2;
    c.save();
    oct(c, px, E_T0 + 4, w, E_T1 - E_T0 - 8, 18);
    c.clip();
    c.fillStyle = endGrad(c, L, px, px + w, t);
    c.fillRect(px, E_T0, w, E_T1 - E_T0);
    if (P.dot) { c.fillStyle = P.dot; c.fillRect(px, E_T0, w, E_T1 - E_T0); }
    const R = 300 * open;
    c.beginPath();
    c.ellipse(TX, LY, R * 0.95, R, 0, 0, Math.PI * 2);
    c.fillStyle = '#0c1013';
    c.fill();
    c.restore();
    c.lineWidth = 2;
    c.strokeStyle = endGrad(c, L, TX - 400, TX + 400, t, L.dim ? 0.4 : 0.85, L.dim ? 62 : L.lit);
    c.beginPath();
    c.ellipse(TX, LY, R * 0.95, R, 0, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = 0.7;
    c.beginPath();
    c.arc(TX, LY, 90 * open, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  }
  // 字（大きく出て縮んで止まる。まわりがその色で光る）
  const ts = t - 0.42;
  if (ts >= 0) {
    const z = 1 + 1.7 * (1 - easeIO(ts / 0.45));
    c.save();
    c.globalAlpha = clamp01(ts / 0.12);
    c.translate(TX, LY + 2);
    c.scale(z, z);
    c.font = `64px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    const w = c.measureText(L.t).width;
    if (!L.dim) {
      c.shadowColor = hsl(endHue(L, 0.5, t), L.sat, 70, 0.9);
      c.shadowBlur = 18;
    }
    c.lineWidth = 5;
    c.strokeStyle = 'rgba(8,12,16,0.9)';
    c.strokeText(L.t, 0, 0);
    c.shadowBlur = 0;
    c.fillStyle = endGrad(c, L, -w / 2, w / 2, t, 1, L.dim ? 78 : 82, L.dim ? 10 : L.sat);
    c.fillText(L.t, 0, 0);
    c.restore();
    // 両側の ✦
    if (ts > 0.45 && !L.dim) {
      c.save();
      c.font = `64px ${FONT}`;
      const hw = c.measureText(L.t).width / 2 + 28;
      const s = 12 * easeBack((ts - 0.45) / 0.3);
      for (const [x, u] of [[TX - hw, 0], [TX + hw, 1]] as const) {
        c.save();
        c.translate(x, LY);
        c.fillStyle = hsl(endHue(L, u, t), L.sat, 85);
        c.beginPath();
        c.moveTo(0, -s);
        c.quadraticCurveTo(0, 0, s * 0.35, 0);
        c.quadraticCurveTo(0, 0, 0, s);
        c.quadraticCurveTo(0, 0, -s * 0.35, 0);
        c.quadraticCurveTo(0, 0, 0, -s);
        c.fill();
        c.restore();
      }
      c.restore();
    }
  }
  // 板が開く瞬間の十字の光と、そのあと舞う星
  const n = END_STARS[e.kind] ?? 0;
  const ts2 = t - 0.33;
  if (n > 0 && ts2 >= 0) {
    const a = Math.max(0, 1 - ts2 / 0.5);
    if (a > 0) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      c.globalAlpha = a;
      let g = c.createLinearGradient(TX - 640, 0, TX + 640, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, '#fff');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(TX - 640, LY - 3, 1280, 6);
      g = c.createLinearGradient(0, LY - 150, 0, LY + 150);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, '#fff');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(TX - 3, LY - 150, 6, 300);
      c.restore();
      endStar(c, TX, LY, 60 * Math.max(0, 1 - ts2), hsl(endHue(L, 0.5, t), L.sat, 80), a);
    }
    c.save();
    c.beginPath();
    c.rect(E_X0, E_T0 - 2, E_X1 - E_X0, E_T1 - E_T0 + 4);
    c.clip();
    for (let i = 0; i < n; i++) {
      const sp = 0.3 + endRnd(i) * 0.7;
      const x = TX + (endRnd(i + 1) - 0.5) * 900 * Math.min(1, ts2 * 2) * sp + Math.sin(ts2 * 2 + i) * 20;
      const y = LY + (endRnd(i + 2) - 0.5) * 130 - ts2 * 20 * sp;
      const tw = 0.5 + 0.5 * Math.sin(ts2 * 12 + i * 1.7);
      endStar(c, x, y, (3 + endRnd(i + 3) * 6) * tw, hsl(endHue(L, endRnd(i), t), L.sat, 75), 0.9 * Math.min(1, ts2 * 4));
    }
    c.restore();
  }
}

// ---------- プレイ画面 ----------

/**
 * アトリエ スキン（プレイ画面の描画の入口）。絵は読み込まずに図形で描くので、用意はいつもできている。
 * 叩いた・ゴーゴーが始まったなどの変わり目を覚えて、演出の時刻に使う
 */
export class AtelierSkin {
  readonly ready = true;
  /** 見えている点数 */
  shownScore = 0;
  /** コンボが増えた時刻 */
  comboAt = -1e9;
  /** ゴーゴーが始まった時刻 */
  gogoAt = -1e9;
  /** 連打の音符の赤み（0〜100）。叩くのをやめて 0.15 秒（100 なら 1.5 秒）たつと、2 ms に 1 ずつ戻る */
  private rollTint = { level: 0, count: 0, at: -1e9 };
  private last = { combo: 0, gogo: false, score: 0, roll: 0 };

  /** 曲を始める前の用意（読み込む絵は無い） */
  prepare(_title?: string, _need?: SkinNeed): Promise<void> {
    return Promise.resolve();
  }
  /** プレイ画面を離れるとき（手放す絵は無い） */
  release() {}
  /** まとめた絵を手放す */
  dropCaches() {
    dropAtelierCaches();
  }

  reset() {
    this.rollTint = { level: 0, count: 0, at: -1e9 };
    this.gogoAt = this.comboAt = -1e9;
    this.last = { combo: 0, gogo: false, score: 0, roll: 0 };
  }

  rollLevel(wall: number) {
    const T = this.rollTint;
    const hold = T.level >= 100 ? 1500 : 150;
    return Math.max(0, T.level - Math.max(0, (wall - T.at - hold) / 2));
  }

  /** 画面に入る音符・小節線の目次（譜面ごと。速さが変わったら作り直す） */
  private noteVis = new WeakMap<object, { course: Course; speed: number; v: { notes: VisibleIndex; bars: VisibleIndex } | null }>();
  visFor(F: PlayFrame) {
    const sp = F.speed;
    if (sp === undefined) return null;
    const states = F.game.states;
    const hit = this.noteVis.get(states);
    if (hit && hit.course === F.course && hit.speed === sp) return hit.v;
    let v: { notes: VisibleIndex; bars: VisibleIndex } | null = null;
    if (sp > 0 && Number.isFinite(sp) && plainScroll(F.course)) {
      const [lo, hi] = jposRange(F.course.jpos);
      const ppb = (T_MEASURE / 4) * sp;
      v = {
        notes: new VisibleIndex(states.map((st) => st.note), ppb, LANE_X - 300, TW + 200, TJX + lo * K, TJX + hi * K),
        bars: new VisibleIndex(F.course.bars, ppb, LANE_X, TW, TJX + lo * K, TJX + hi * K),
      };
    }
    this.noteVis.set(states, { course: F.course, speed: sp, v });
    return v;
  }

  /** 「コ」: ド・コ・ドン と続くときだけ（それ以外の 16 分の続きはみな「ド」） */
  private koCache = new WeakMap<Game, Map<Note, boolean>>();
  label(game: Game, n: Note, base: (n: Note) => string | undefined) {
    const l = base(n);
    if (l !== 'コ') return l;
    let m = this.koCache.get(game);
    if (!m) {
      m = new Map();
      const notes = game.states.map((s) => s.note);
      for (let i = 0; i < notes.length; i++) {
        const nx = notes[i + 1];
        const nn = notes[i + 2];
        m.set(notes[i], !!nx && (nx.type === 'don' || nx.type === 'bigDon') && (!nn || nn.time - nx.time >= 60 / nx.bpm / 2 - 1e-3));
      }
      this.koCache.set(game, m);
    }
    return m.get(n) ? 'コ' : 'ド';
  }

  /** 叩いた音符が魂へ飛ぶ道（theta = 36°〜140°） */
  flyPos(theta: number, jx: number) {
    const sx = jx / K;
    const r = (theta * Math.PI) / 180;
    return { x: (sx + 499 - Math.cos(r) * 499 - 85) * K, y: (260 - Math.sin(r) * 559 + 329 - (96 / 180) * theta) * K };
  }

  private watch(F: PlayFrame, gogo: boolean) {
    const st = F.game.stats;
    const { wall } = F;
    const L = this.last;
    if (st.combo < L.combo && st.combo === 0 && st.score < L.score) this.reset();
    if (gogo && !L.gogo) this.gogoAt = wall;
    if (st.combo > L.combo) this.comboAt = wall;
    const r = F.fx.rollFx;
    if (r && r.t !== L.roll) {
      L.roll = r.t;
      // 時刻は叩いた時（描いた時ではなく）。録画で区間の途中から描き始めても同じになるように
      const at = r.t;
      if (!r.balloon) {
        // 連打の音符の色: 1 打ごとに赤みが 10 増える（100 まで）
        const T = this.rollTint;
        if (r.count < T.count) T.level = 0;
        T.level = Math.min(100, this.rollLevel(at) + 10 * Math.max(1, r.count - T.count));
        T.count = r.count;
        T.at = at;
      }
    }
    this.shownScore = st.score;
    L.combo = st.combo;
    L.gogo = gogo;
    L.score = st.score;
  }

  /** 1 コマ描く（1920×1080 の座標） */
  /**
   * オンライン対戦の相手の段: 自分の段（レーンと左のパネル）と同じ形を、(left, top)（1280×720 の座標）から k 倍に縮めて描く。
   * 音符の大きさも間隔も同じ割合で縮める（自分と同じ速さに見える。見える長さも自分と同じ）。
   * clipW: 列の幅（1280×720 の座標。はみ出たレーンを切る）。compact: パネルを点数・コンボ・名前だけの細いものにして、その分レーンを左へ広げる
   */
  drawOpp(c: CanvasRenderingContext2D, F: PlayFrame, o: OppPanel, left: number, top: number, k: number, clipW: number) {
    loadFonts();
    const jx = TJX + F.jpos * K;
    const gogo = F.course.gogo.some(([a, b]) => F.now >= a && F.now < b);
    c.save();
    c.scale(K, K);
    c.translate(left, top);
    c.beginPath();
    c.rect(0, 0, clipW, 180 * k);
    c.clip();
    c.scale(k, k);
    c.translate(0, -184);
    try {
      c.save();
      // レーンが光る・判定枠が光る（drawLane）、火花、良・可・不可の字。音符が飛んでいくのと太鼓は出さない
      drawLane(c, F, gogo, jx / K, -1e9);
      drawNotes(this, c, F, jx);
      drawHits(c, F, jx / K);
      oppJudge(c, F, jx / K);
      c.restore();
      compactPanel(c, F, o);
    } finally {
      c.restore();
    }
  }

  /** オンライン対戦: 人のいない枠に出すダミーのレーン（相手の段と同じ形を灰色で。点数・数は「-」、名前は「空き」。透けさせない） */
  drawDummy(c: CanvasRenderingContext2D, F: PlayFrame, left: number, top: number, k: number, clipW: number) {
    const jx = TJX + F.jpos * K;
    const W = OPP_PANEL_W;
    const R = 1285;
    c.save();
    c.scale(K, K);
    c.translate(left, top);
    c.beginPath();
    c.rect(0, 0, clipW, 180 * k);
    c.clip();
    c.scale(k, k);
    c.translate(0, -184);
    try {
      // 灰色の空席: 相手の段と同じ形を灰色で、数は「-」
      c.fillStyle = '#1a1e20';
      c.fillRect(-5, 184, R + 5, 174);
      c.fillStyle = vgrad(c, 186, 326, '#202426', '#15181a');
      c.fillRect(W, 186, R - W, 140);
      c.fillStyle = '#141719';
      c.fillRect(W, 326, R - W, 26);
      c.beginPath();
      c.arc(jx / K, NOTE_Y, 51.5, 0, Math.PI * 2);
      c.lineWidth = 3; c.strokeStyle = '#3d4245'; c.stroke();
      c.beginPath();
      c.arc(jx / K, NOTE_Y, 34, 0, Math.PI * 2);
      c.lineWidth = 3.5; c.strokeStyle = '#4a5054'; c.stroke();
      c.fillStyle = vgrad(c, 186, 350, '#3a4145', '#262b2e');
      c.fillRect(0, 186, W, 164);
      const sc = (W + 2) / 326;
      const py = 350 - 78 * sc;
      c.fillStyle = '#555c60';
      c.fillRect(0, 186, 14, py - 186);
      scoreBoxes(c, '#6c7377', '#1c2022');
      text(c, '------', 202, 209, 38, '#6c7377', 'right');
      countRow(c, py, ['-', '-', '-', '-'], '#8a9196', ['#8a9196', '#8a9196', '#8a9196', '#8a9196']);
      c.save();
      c.translate(-4, py);
      c.scale(sc, sc);
      oct(c, 5, 3, 321, 75, 11);
      c.fillStyle = '#9aa1a5';
      c.fill();
      c.fillStyle = '#6c7377';
      c.fillRect(5, 3, 63, 75);
      text(c, '--', 36, 41, 27, '#d5d9db');
      text(c, '空き', 197, 41, 24, '#3a4044', 'center');
      c.restore();
    } finally {
      c.restore();
    }
  }

  /**
   * オンライン対戦: 空いた枠に出す順位表（1280×720 の座標の (x, y) から w×h）。
   * 点数の高い順に、順位・番号・名前・点数・良・可・不可。4 人までは 1 列、それより多ければ 2 列
   */
  drawRank(c: CanvasRenderingContext2D, list: { pno: number; name: string; score: number; counts: number[]; me: boolean }[], x: number, y: number, w: number, h: number) {
    loadFonts();
    c.save();
    c.scale(K, K);
    rankTable(c, list, x, y, w, h);
    c.restore();
  }


  draw(c: CanvasRenderingContext2D, F: PlayFrame) {
    const { course, now, wall } = F;
    const gogo = course.gogo.some(([a, b]) => now >= a && now < b);
    c.imageSmoothingEnabled = true;
    this.watch(F, gogo);
    drawAtelier(this, c, F, TJX + F.jpos * K, gogo);
    // 演出の 7 秒後から 1.8 秒で暗くして、結果の画面へ
    if (!F.laneOnly && F.end && END_KINDS.has(F.end.kind)) {
      const a = (wall - F.end.t - END_FADE_AT) / END_FADE;
      if (a > 0) {
        c.save();
        c.globalAlpha = Math.min(1, a);
        c.fillStyle = '#000';
        c.fillRect(0, 0, TW, TH);
        c.restore();
      }
    }
  }
}

function drawAtelier(sk: AtelierSkin, c: CanvasRenderingContext2D, F: PlayFrame, jx: number, gogo: boolean) {
  loadFonts();
  const all = !F.laneOnly;
  const st = F.game.stats;
  c.save();
  c.scale(K, K);
  if (all && !F.bgMode) {
    // ほかの画面と同じく、絵と左右反転を並べた 1 枚をゆっくり左へ流す（同じ時計）
    const bg = rasterTile(c, atelierBgName(), 1280, 720);
    if (bg) {
      const x = bgPhase() * 2560;
      c.drawImage(bg, -x, 0, 2560, 720);
      if (x > 1280) c.drawImage(bg, 2560 - x, 0, 2560, 720);
    } else { c.fillStyle = '#050b0c'; c.fillRect(0, 0, 1280, 720); }
    // 設定の「動画の明るさ」で暗くする
    const dim = 1 - Math.max(0, Math.min(1, F.bgBright ?? 1));
    if (dim > 0.001) { c.fillStyle = `rgba(0,0,0,${dim})`; c.fillRect(0, 0, 1280, 720); }
  }
  if (all) drawTitle(c, F);
  if (all) drawGauge(c, st.gauge, F.wall, F.game.clearLine);
  drawLane(c, F, gogo, jx / K, sk.gogoAt);
  drawNotes(sk, c, F, jx);
  drawPanel(sk, c, F);
  if (all && F.hud) hudExtra(c, F, F.hud);
  drawHits(c, F, jx / K);
  if (all) gogoSplash(c, F.wall, sk.gogoAt, jx / K);
  if (all) drawFlyers(sk, c, F, jx);
  c.restore();
  c.save();
  c.scale(K, K);
  drawEndAt(c, F, jx / K);
  if (!F.laneOnly) drawRollPlate(c, F, jx / K);
  drawJudge(c, F, jx / K);
  c.restore();
}

function drawTitle(c: CanvasRenderingContext2D, F: PlayFrame) {
  const t = F.info.sub && !F.info.sub.startsWith('--') ? F.info.title : F.info.title;
  const g = F.info.folder?.name ?? F.info.genre ?? '';
  const E = edge();
  bake(c, `title|${t}|${g}|${E.key}`, 0, 0, [540, 0, 1262, 100], (b) => paintTitle(b, t, g));
}
function paintTitle(c: CanvasRenderingContext2D, t: string, g: string) {
  // 白い字＋黒い縁＋黒い影（背景と色がかぶっても読めるように）
  c.save();
  c.shadowColor = 'rgba(10,13,15,0.55)';
  c.shadowBlur = 5;
  c.shadowOffsetY = 2;
  text(c, t, 1250, 39, 34, '#fff', 'right', ['#0a0d0f', 5], 700);
  c.restore();
  if (!g) return;
  const E = edge();
  oct(c, 1060, 66, 190, 26, 8);
  c.fillStyle = E.c;
  if (E.w > 0) c.fill();
  oct(c, 1062, 68, 186, 22, 7);
  c.fillStyle = '#126075';
  c.fill();
  text(c, g, 1155, 79, 14, '#fff', 'center', undefined, 170);
}

/**
 * 魂ゲージ（50 マス）。クリアの線（％）の 1 マス手前から黄色い高いマスになる（OpenTaiko と同じ。80% なら 40 マス目から）
 */
function drawGauge(c: CanvasRenderingContext2D, gauge: number, wall: number, line = CLEAR_LINE) {
  const E = edge();
  const lit = Math.floor(gauge / 2);
  const full = gauge >= 100;
  const glow = full ? 0.5 + 0.5 * Math.sin(wall / 120) : 0;
  const n0 = Math.max(1, Math.min(48, Math.round(line / 2) - 1));
  const xs = 494 + 14 * n0;
  // 枠と赤いマス（点いている数が変わったときだけ作り直す）
  bake(c, `gauge|${n0}|${Math.min(lit, n0)}|${E.key}`, 0, 0, [480, 128, 1292, 196], (g) => gaugeBase(g, lit, n0));
  for (let k = 0; k < 50 - n0; k++) {
    const i = n0 + k;
    const x = xs + 0.5 + 14 * k;
    c.beginPath();
    if (k === 0) { c.moveTo(x, 187.5); c.lineTo(x, 162.5); c.lineTo(x + 11, 151.5); c.lineTo(x + 11, 187.5); }
    else if (k === 1) { c.moveTo(x, 187.5); c.lineTo(x, 148.5); c.lineTo(x + 4, 144.5); c.lineTo(x + 11, 144.5); c.lineTo(x + 11, 187.5); }
    else c.rect(x, 144.5, 11, 43);
    c.closePath();
    c.fillStyle = i < lit ? (full ? mix('#ffd23a', '#fff6c8', glow) : '#ffc21a') : '#4a3d14';
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = E.c;
    c.stroke();
  }
  const clear = gauge >= line;
  bake(c, `gaugeText|${clear ? 1 : 0}|${n0}`, 0, 0, [1034 - 14 * (39 - n0), 118, 1272, 202], (g) => {
    g.save();
    g.shadowColor = 'rgba(10,13,15,0.55)';
    g.shadowBlur = 3;
    g.shadowOffsetY = 1;
    text(g, 'CLEAR', xs + 6, 157, 15, '#fff', 'left', ['#0a0d0f', 4]);
    g.restore();
    text(g, '魂', 1224, 165, 58, clear ? '#8fe7ff' : '#4aaac4', 'center', ['#000', 2]);
  });
}
function gaugeBase(c: CanvasRenderingContext2D, lit: number, n0 = 39) {
  const xs = 494 + 14 * n0;
  c.beginPath();
  c.moveTo(485, 191); c.lineTo(485, 160); c.lineTo(xs - 2, 160); c.lineTo(xs + 22, 136); c.lineTo(1285, 136); c.lineTo(1285, 191);
  c.closePath();
  c.fillStyle = '#0c1518';
  c.fill();
  const E = edge();
  c.lineWidth = 3 * E.w;
  c.strokeStyle = E.c;
  if (E.w > 0) c.stroke();
  for (let i = 0; i < n0; i++) {
    c.fillStyle = i < lit ? '#f2442b' : '#5a1612';
    c.fillRect(494 + 14 * i, 166, 12, 22);
    c.lineWidth = 1;
    c.strokeStyle = E.c;
    c.strokeRect(494.5 + 14 * i, 166.5, 11, 21);
  }
}

/** 分岐ごとのレーンの色（TNDE と同じ: 普通はそのまま、玄人は青緑、達人は赤紫） */
const BRANCH_TINT = ['', 'rgba(43,82,103,0.9)', 'rgba(119,36,102,0.9)'];
const BRANCH_NAME = ['NORMAL', 'EXPERT', 'MASTER'];
/**
 * 分岐の色の重ね方（下から順に [色, 濃さ]）。
 * 上がるときは前の色の上に新しい色を濃くしていく。下がるときはその逆で、新しい色の上に前の色を重ねて薄くしていく
 */
export function branchLayers(from: number, cur: number, p: number): [string, number][] {
  const out: [string, number][] = [];
  const add = (b: number, a: number) => { if (BRANCH_TINT[b] && a > 0) out.push([BRANCH_TINT[b], a]); };
  if (p >= 1 || from === cur) add(cur, 1);
  else if (cur > from) { add(from, 1); add(cur, p); }
  else { add(cur, 1); add(from, 1 - p); }
  return out;
}
/** 戻ってから加速する動き（0〜1） */
function easeInBack(t: number) {
  const c1 = 1.70158;
  return (c1 + 1) * t * t * t - c1 * t * t;
}
/**
 * 分岐の名前（レーンの右端）。上がるときは前の名前が上へ抜けて新しい名前が下から入り、下がるときはその逆
 * （OpenTaiko の TYPE-B に合わせる。動きは切り替えの 8 割の時間で終える）
 */
function branchLabel(c: CanvasRenderingContext2D, F: PlayFrame) {
  const br = F.branch;
  if (!br) return;
  const one = (b: number, dy: number, a: number) => {
    if (a <= 0) return;
    c.save();
    c.globalAlpha *= a;
    text(c, BRANCH_NAME[b] ?? BRANCH_NAME[0], 1250, 254 + dy, 46, '#fff', 'right');
    c.restore();
  };
  if (br.p >= 1 || br.from === br.cur) one(br.cur, 0, 1);
  else {
    const dir = br.cur > br.from ? -1 : 1;
    const e = easeInBack(Math.min(1, br.p / 0.8));
    one(br.from, dir * 20 * e, 1 - br.p);
    one(br.cur, dir * 20 * (e - 1), br.p);
  }
}
function drawLane(c: CanvasRenderingContext2D, F: PlayFrame, gogo: boolean, jx: number, gogoAt: number) {
  const lp = c.createLinearGradient(-5, 0, 333, 0);
  lp.addColorStop(0, '#126075');
  lp.addColorStop(1, '#0e3f4c');
  c.fillStyle = lp;
  c.fillRect(-5, 184, 338, 174);
  c.save();
  if (F.bgMode === 'full') c.globalAlpha = 0.82;
  c.fillStyle = vgrad(c, 186, 326, '#142327', '#0b1417');
  c.fillRect(333, 186, (LANE_R - 333), 140);
  const br = F.branch;
  if (br) {
    for (const [tint, a] of branchLayers(br.from, br.cur, br.p)) {
      c.save();
      c.globalAlpha *= a;
      c.fillStyle = tint;
      c.fillRect(333, 186, (LANE_R - 333), 140);
      c.restore();
    }
  }
  if (gogo) gogoLane(c, F.wall, gogoAt, jx);
  c.restore();
  // 叩いた色（ドン 赤・カッ 青）と、音符を叩けたとき（黄）
  const { wall } = F;
  let don = -1e9, ka = -1e9, hit = -1e9;
  for (const f of F.fx.flashes) if (f.kind === 'don') don = Math.max(don, f.t); else ka = Math.max(ka, f.t);
  for (const b of F.fx.bursts) if (b.judge !== 'bad') hit = Math.max(hit, b.t);
  const flash = (col: string, t: number) => {
    const ms = wall - t;
    if (ms < 0 || ms >= 200) return;
    c.save();
    c.globalAlpha = 0.22 * (ms < 100 ? 1 : 1 - (ms - 100) / 100);
    c.fillStyle = col;
    c.fillRect(333, 186, (LANE_R - 333), 140);
    c.restore();
  };
  flash(COL.don, don);
  flash(COL.ka, ka);
  flash('#ffd23a', hit);
  c.save();
  c.beginPath();
  c.rect(333, 186, (LANE_R - 333), 140);
  c.clip();
  branchLabel(c, F);
  c.restore();
  c.fillStyle = '#132024';
  c.fillRect(333, 326, (LANE_R - 333), 26);
  const E = edge();
  c.strokeStyle = E.c;
  if (E.w > 0) {
    c.lineWidth = 6 * E.w;
    c.beginPath();
    c.moveTo(-5, 184 + 3 * E.w); c.lineTo(333, 184 + 3 * E.w);
    c.moveTo(333, 186 + 3 * E.w); c.lineTo(LANE_R, 186 + 3 * E.w);
    c.moveTo(-5, 358 - 3 * E.w); c.lineTo(LANE_R, 358 - 3 * E.w);
    c.stroke();
  }
  if (E.w > 0 && E.inner) {
    c.lineWidth = 5 * E.w;
    c.beginPath();
    c.moveTo(330.5, 184); c.lineTo(330.5, 358);
    c.stroke();
    c.lineWidth = 2 * E.w;
    c.beginPath();
    c.moveTo(333, 326); c.lineTo(LANE_R, 326);
    c.stroke();
  }
  if (gogo) gogoJudge(c, F.wall, gogoAt, jx);
  // 判定枠（TNDE と同じ形と灰色: 大音符の輪・小音符の輪・中の円。光は無し）
  bake(c, 'jf2', jx, NOTE_Y, [-56, -56, 56, 56], (g) => {
    g.beginPath();
    g.arc(0, 0, 51.5, 0, Math.PI * 2);
    g.lineWidth = 3;
    g.strokeStyle = '#666464';
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 34, 0, Math.PI * 2);
    g.lineWidth = 3.5;
    g.strokeStyle = '#878585';
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 26, 0, Math.PI * 2);
    g.fillStyle = '#565454';
    g.fill();
  }, 4);
  hitGlow(c, F, jx);
}

function drawNotes(sk: AtelierSkin, c: CanvasRenderingContext2D, F: PlayFrame, jxc: number) {
  const { game, now, wall } = F;
  const lv = sk.visFor(F);
  const T_Q = 1424 / 4;
  const X = (t: number, b: number | undefined, n: { bpm: number; scroll: number }) => (jxc + F.adv(t, b, n) * T_Q) / K;
  const Y = (t: number, b: number | undefined, n: { bpm: number; scrollY?: number }) => (n.scrollY ? (F.advY(t, b, n) * T_Q) / K : 0);
  c.save();
  c.beginPath();
  c.rect(LANE_X0, 0, LANE_R - 5 - LANE_X0, 720);
  c.clip();
  const bars = F.course.bars;
  const ew = edge().w;
  const barTop = 186 + 6 * ew;
  const barBot = 326 - ew;
  const barIdx = lv ? lv.bars.at(now) : null;
  const nb = barIdx ? barIdx.length : bars.length;
  for (let j = 0; j < nb; j++) {
    const b = bars[barIdx ? barIdx[j] : j];
    const x = X(b.time, b.beat, b);
    if (x < LANE_X0 || x > LANE_R - 5) continue;
    const dy = Y(b.time, b.beat, b);
    c.fillStyle = b.branch ? '#ffd400' : 'rgba(255,255,255,0.33)';
    // レーンの上の縁から下の仕切りまで（すき間なし）
    c.fillRect(x - 1.3, barTop + dy, 2.6, barBot - barTop);
  }
  const states = game.states;
  const noteIdx = lv ? lv.notes.at(now) : null;
  const labels: [string, number, number][] = [];
  for (let k = (noteIdx ? noteIdx.length : states.length) - 1; k >= 0; k--) {
    const i = noteIdx ? noteIdx[k] : k;
    const s = states[i];
    const n = s.note;
    if (s.skip || (n.sec !== undefined && !game.active(n))) continue;
    const long = n.type === 'roll' || n.type === 'bigRoll' || n.type === 'balloon';
    if (s.done && !s.missed && !long) continue;
    let x = X(n.time, n.beat, n);
    const endX = n.endTime !== undefined ? X(n.endTime, n.endBeat, n) : x;
    if (Math.max(x, endX) < LANE_X0 - 200 || x > LANE_R - 5 + 140) continue;
    const y = NOTE_Y + Y(n.time, n.beat, n);
    if (n.type === 'balloon') {
      if (s.done && s.count >= (n.hits ?? 5)) continue;
      if (now >= (n.endTime ?? n.time)) continue;
      // 叩き始めたら、終わりまで判定枠に止めておく
      if (now >= n.time) x = jxc / K;
      if (!F.doron) balloonBaked(c, x, y);
      labels.push(['ふうせん', x, y]);
    } else if (n.type === 'roll' || n.type === 'bigRoll') {
      const big = n.type === 'bigRoll';
      const hitting = now >= n.time && now <= (n.endTime ?? n.time);
      const col = hitting ? mix(COL.roll, COL.don, Math.min(1, sk.rollLevel(wall) / 100)) : COL.roll;
      if (!F.doron) rollNote(c, x, endX, y, big, col, !hitting);
      labels.push([big ? '連打(大)' : '連打', x, y]);
    } else {
      const big = n.type === 'bigDon' || n.type === 'bigKa';
      if (!F.doron) circBaked(c, x, y, big, n.type === 'don' || n.type === 'bigDon' ? COL.don : COL.ka);
      const l = sk.label(game, n, F.labels);
      if (l) labels.push([big ? (n.type === 'bigDon' ? 'ドン(大)' : 'カッ(大)') : l, x, y]);
    }
  }
  c.restore();
  c.save();
  c.beginPath();
  c.rect(LANE_X0, 326, LANE_R - 5 - LANE_X0, 28);
  c.clip();
  for (const [l, x, y] of labels) textBaked(c, l, x, LABEL_Y + (y - NOTE_Y), 17, '#dfeef2', 'center', undefined, Infinity, 4);
  c.restore();
}

function drawPanel(sk: AtelierSkin, c: CanvasRenderingContext2D, F: PlayFrame) {
  // 動かない所（点数の枠・難易度・演奏オプション・ネームプレート・太鼓）はまとめた絵を貼る
  const E = edge();
  const drum = raster(c, 'drum.svg', 120, 133);
  const key = `panel|${E.key}|${F.info.course}|${F.info.level}|${JSON.stringify(F.mods ?? null)}|${F.title}|${F.name}|${JSON.stringify(F.profile ?? null)}|${drum ? 1 : 0}`;
  bake(c, key, 0, 0, [-6, 185, 337, 352], (g) => panelBase(g, F, drum));
  text(c, String(Math.max(0, Math.floor(sk.shownScore))), 184, 209, 28, '#fff', 'right');
  if (F.counts) drawCounts(c, F.counts);
  drumFlash(c, F);
  drawCombo(sk, c, F);
}
/**
 * ひとりで遊ぶとき: パネルの上に良・可・不可・連打（C3: 割合の棒と数）、下に拍子（B2: ます目と進む線）。
 * オンライン対戦では出さない（レーンの範囲だけを使う）
 */
function hudExtra(c: CanvasRenderingContext2D, F: PlayFrame, on: { counts: boolean; beat: boolean }) {
  const E3: [string, number] = ['#0b1417', 3];
  const E4: [string, number] = ['#0b1417', 4];
  const glass = (x: number, y: number, w: number, h: number) => {
    c.fillStyle = 'rgba(10,20,24,0.72)';
    oct(c, x, y, w, h, 8);
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.2)';
    c.lineWidth = 1.5;
    c.stroke();
  };
  if (on.counts) {
    const st = F.game.stats;
    const cnt = [st.good, st.ok, st.bad, st.rolls];
    const L = ['良', '可', '不可', '連打'];
    glass(4, 108, 326, 72);
    const tot = cnt[0] + cnt[1] + cnt[2];
    const bw = 306;
    if (tot === 0) {
      c.fillStyle = 'rgba(255,255,255,0.15)';
      c.fillRect(14, 118, bw, 10);
    } else {
      let x = 14;
      for (let i = 0; i < 3; i++) {
        const w = (bw * cnt[i]) / tot;
        c.fillStyle = COUNT_COL[i];
        c.fillRect(x, 118, w, 10);
        x += w;
      }
    }
    cnt.forEach((n, i) => {
      const x = 14 + i * 78;
      text(c, L[i], x, 146, 14, COUNT_COL[i], 'left', E3);
      text(c, String(n), x + 70, 164, 22, '#fff', 'right', E4);
    });
  }
  if (on.beat) {
    const b = beatAtNow(F);
    if (!b) return;
    const y0 = 366;
    glass(4, y0, 326, 54);
    text(c, b.meter, 46, y0 + 27, 22, '#fff', 'center', E4);
    const x0 = 94, w = 226;
    const n = Math.min(16, Math.max(1, Math.round(b.num)));
    const cw = w / n;
    const beat = Math.floor(b.pos * n);
    for (let i = 0; i < n; i++) {
      c.fillStyle = i < beat ? 'rgba(94,204,235,0.55)' : i === beat ? 'rgba(94,204,235,0.85)' : 'rgba(255,255,255,0.12)';
      oct(c, x0 + cw * i + 2, y0 + 12, cw - 4, 30, Math.min(4, (cw - 4) / 3));
      c.fill();
    }
    if (b.pos >= 0) {
      c.fillStyle = '#fff';
      c.fillRect(x0 + w * b.pos - 1.5, y0 + 6, 3, 42);
    }
  }
}
/** 今の小節の拍子と、小節の中の位置（0〜1。BPM が小節の途中で変わっても拍の長さで数える。最初の小節より前は -1） */
function beatAtNow(F: PlayFrame): { meter: string; num: number; pos: number } | null {
  const ms = F.course.measures;
  if (!ms?.length) return null;
  const now = F.now;
  let mi = -1;
  for (let i = 0; i < ms.length; i++) if (ms[i].time <= now + 1e-6) mi = i; else break;
  const m = ms[Math.max(0, mi)];
  const meter = `${+m.num.toFixed(2)}/${+m.den.toFixed(2)}`;
  if (mi < 0) return { meter, num: m.num, pos: -1 };
  const end = mi + 1 < ms.length ? ms[mi + 1].time : Infinity;
  // 小節の始まりから今までの拍の数（1 拍 = den 分音符）
  const ps = F.course.params ?? [];
  const beatsBetween = (a: number, b: number) => {
    let bpm = 120;
    for (const p of ps) if (p.time <= a + 1e-9) bpm = p.bpm; else break;
    let t = a, sum = 0;
    for (const p of ps) {
      if (p.time <= a + 1e-9) continue;
      if (p.time >= b) break;
      sum += ((p.time - t) * bpm) / 60;
      t = p.time;
      bpm = p.bpm;
    }
    sum += ((b - t) * bpm) / 60;
    return (sum * m.den) / 4;
  };
  const total = Number.isFinite(end) ? beatsBetween(m.time, end) : m.num;
  const pos = Math.max(0, Math.min(0.9999, beatsBetween(m.time, now) / Math.max(1e-6, total)));
  return { meter, num: m.num, pos };
}
/** 良・可・不可・連打の字の色 */
/** 相手のレーン: 良・可・不可の字（自分のレーンと同じ大きさを段と同じ割合で縮めて、判定枠とレーンの上の端のあいだに） */
function oppJudge(c: CanvasRenderingContext2D, F: PlayFrame, jx: number) {
  const j = F.fx.judgeFx;
  if (!j) return;
  const ms = F.wall - j.t;
  if (ms < 0 || ms >= 300) return;
  const y = 210;
  bake(c, `jd|${j.judge}`, jx, y + 6 * Math.min(1, ms / 83), [-72, -42, 72, 42], (g) => paintJudge(g, j.judge), 4);
}
/** オンライン対戦のパネル: 点数とコンボの黒い枠（「コンボ」は枠の左上に小さく） */
function scoreBoxes(c: CanvasRenderingContext2D, ink = '#93cde2', box = '#060b0c') {
  const W = OPP_PANEL_W;
  c.fillStyle = box;
  oct(c, 18, 188, 192, 42, 6);
  c.fill();
  oct(c, 214, 188, W - 218, 42, 6);
  c.fill();
  textBaked(c, 'コンボ', 222, 197, 10, ink, 'left');
}
/** オンライン対戦のパネル: 良・可・不可・連打を 1 行に */
function countRow(c: CanvasRenderingContext2D, py: number, vals: (number | string)[], ink: string, labCol: string[]) {
  const W = OPP_PANEL_W;
  const L = ['良', '可', '不可', '連打'];
  const top = 234;
  const cw = (W - 14) / 4;
  c.fillStyle = 'rgba(8,20,24,0.55)';
  c.fillRect(14, top, W - 14, py - top - 2);
  const m = (top + py - 2) / 2;
  vals.forEach((n, i) => {
    const x = 14 + cw * i + cw / 2;
    text(c, L[i], x, m - 9.5, 12, labCol[i], 'center', ['#0b1417', 3]);
    text(c, String(n), x, m + 6.6, 21, ink, 'center', ['#0b1417', 4]);
  });
}
/** オンライン対戦: 相手のパネル（左に番号の色の帯、上に点数とコンボの枠、中に良・可・不可・連打、下にいつものネームプレート） */
function compactPanel(c: CanvasRenderingContext2D, F: PlayFrame, o: OppPanel) {
  const W = OPP_PANEL_W;
  const pn = F.pno ?? 1;
  const [p1, p2] = PNO_COL[(pn - 1) % PNO_COL.length];
  const cnt = F.counts ?? [0, 0, 0, 0];
  const sc = (W + 2) / 326;
  const py = 350 - 78 * sc;
  c.fillStyle = vgrad(c, 186, 350, '#1d5968', '#0f3540');
  c.fillRect(0, 186, W, 164);
  c.fillStyle = vgrad(c, 186, py, p1, p2);
  c.fillRect(0, 186, 14, py - 186);
  const score = String(Math.max(0, Math.floor(o.score)));
  scoreBoxes(c);
  text(c, score, 202, 209, 38, '#fff', 'right');
  if (o.combo >= 10) text(c, String(o.combo), W - 10, 209, 38, '#f4fdff', 'right');
  countRow(c, py, cnt, '#fff', COUNT_COL);
  drawPlate(c, F, -4, py, sc);
}
/** オンライン対戦の順位表: 点数の高い順。行の後ろに点数に合わせた長さの棒（番号の色）。1 位の行は大きく */
function rankTable(c: CanvasRenderingContext2D, list: { pno: number; name: string; score: number; counts: number[]; me: boolean }[], x: number, y: number, w: number, h: number) {
  const rows = [...list].sort((a, b) => b.score - a.score);
  const cols = rows.length > 4 ? 2 : 1;
  const per = Math.ceil(rows.length / cols);
  const TOP = 1.5;
  const cw = w / cols;
  const E3: [string, number] = ['#0b1417', 3];
  const best = Math.max(1, rows[0]?.score ?? 1);
  c.fillStyle = vgrad(c, y, y + h, '#1d5968', '#0f3540');
  c.fillRect(x, y, w, h);
  for (let col = 0; col < cols; col++) {
    const cx = x + col * cw;
    const rh = h / Math.max(per - 1 + (col === 0 ? TOP : 1), 4);
    const nw = 34;
    const sx = cx + cw - 6 - nw * 3;
    let cy = y;
    for (let r = 0; r < per; r++) {
      const i = col * per + r;
      const it = rows[i];
      if (!it) break;
      const big = i === 0;
      const hh = big ? rh * TOP : rh;
      const my = cy + hh / 2;
      const fs = Math.min(big ? 21 : 15, hh * 0.62);
      const [p1, p2] = PNO_COL[(it.pno - 1) % PNO_COL.length];
      c.fillStyle = p1;
      c.globalAlpha = 0.38;
      c.fillRect(cx + 2, cy + 2, (cw - 4) * Math.max(0, it.score) / best, hh - 4);
      c.globalAlpha = 1;
      if (it.me) {
        c.fillStyle = 'rgba(255,255,255,0.16)';
        c.fillRect(cx + 2, cy + 1, cw - 4, hh - 2);
      }
      const tw = big ? 34 : 22;
      if (big) {
        c.fillStyle = vgrad(c, cy, cy + hh, '#ffe27a', '#d9a21c');
        oct(c, cx + 3, cy + 3, tw, hh - 6, 5);
        c.fill();
        text(c, '1', cx + 3 + tw / 2, my, fs + 1, '#3a2600');
      } else text(c, String(i + 1), cx + 3 + tw / 2, my, fs + 1, '#fff', 'center', E3);
      const bx = cx + tw + 7;
      const bw = big ? 34 : 24;
      c.fillStyle = vgrad(c, cy, cy + hh, p1, p2);
      c.fillRect(bx, cy + hh * 0.15, bw, hh * 0.7);
      text(c, `${it.pno}P`, bx + bw / 2, my, fs - 3, '#fff');
      it.counts.slice(0, 3).forEach((n, j) => text(c, String(n), sx + nw * (j + 1), my, fs - 1, COUNT_COL[j], 'right', E3));
      const st = String(Math.floor(it.score));
      text(c, st, sx - 4, my, fs, '#fff', 'right', E3);
      const nx = bx + bw + 5;
      text(c, it.name, nx, my, fs - 1, '#fff', 'left', E3, Math.max(20, sx - 12 - st.length * fs * 0.8 - nx));
      cy += hh;
    }
  }
}
const COUNT_COL = ['#ffd23a', '#ffffff', '#9db4ff', '#ff9a4a'];
/** オンライン対戦: 良・可・不可・連打の数（難易度の右） */
function drawCounts(c: CanvasRenderingContext2D, [good, ok, bad, roll]: [number, number, number, number]) {
  const rows: [string, number, string][] = [['良', good, COUNT_COL[0]], ['可', ok, COUNT_COL[1]], ['不可', bad, COUNT_COL[2]], ['連打', roll, COUNT_COL[3]]];
  rows.forEach(([l, v, col], i) => {
    const y = 240 + i * 16;
    text(c, l, 106, y, 14, col, 'left', ['#0b1417', 4]);
    text(c, String(v), 196, y, 15, '#fff', 'right', ['#0b1417', 4]);
  });
}
/** プレイヤーの番号の色（1P 赤・2P 青・3P 黄・4P 緑 …） */
const PNO_COL: [string, string][] = [['#f0503c', '#a8221a'], ['#4aa3dc', '#1e5f9a'], ['#f0b93a', '#a8740c'], ['#4cc27a', '#1d7a44'], ['#b07ae0', '#6a3aa8'], ['#f07ab0', '#a83a6e'], ['#7ad0d0', '#2a8a8a'], ['#a0a8b0', '#5a6068']];
function panelBase(c: CanvasRenderingContext2D, F: PlayFrame, drum: HTMLCanvasElement | null) {
  // 点数（上の縁と左の端にくっつける。右下だけ斜め）
  const cut = (x: number, y: number, w: number, h: number, k: number) => {
    c.beginPath();
    c.moveTo(x, y); c.lineTo(x + w, y); c.lineTo(x + w, y + h - k); c.lineTo(x + w - k, y + h); c.lineTo(x, y + h);
    c.closePath();
  };
  const E = edge();
  const b = (E.inner ? 3 : 0) * E.w;
  cut(-5, 189, 207, 40, 12);
  c.fillStyle = E.c;
  c.fill();
  cut(-5, 189, 207 - b, 40 - b, 12 - b * 0.4);
  c.fillStyle = '#060b0c';
  c.fill();
  // 難易度: ひし形にレベルの数字、その下に難易度名
  const [name, c1, c2] = COURSE[F.info.course] ?? COURSE.Oni;
  const dia = (i: number) => {
    c.beginPath();
    c.moveTo(63, 234 + i); c.lineTo(94 - i, 261); c.lineTo(63, 288 - i); c.lineTo(32 + i, 261);
    c.closePath();
  };
  dia(0);
  c.fillStyle = E.c;
  c.fill();
  dia(3 * E.w);
  c.fillStyle = vgrad(c, 234, 288, c1, c2);
  c.fill();
  if (F.info.level >= 0) text(c, String(F.info.level), 63, 258, 25, '#fff', 'center', ['#000', 4]);
  text(c, name, 63, 279, 14, '#fff', 'center', ['#000', 4]);
  drawMods(c, F.mods);
  drawPlate(c, F);
  // 太鼓
  if (drum) c.drawImage(drum, 207, 205, 120, 133);
}
/** ネームプレート（TNDE と同じ所・同じ並び。形は ui/atelierPlate.ts の HTML 版と同じ。330×81 の座標で描いて 220×54 に縮める） */
function drawPlate(c: CanvasRenderingContext2D, F: PlayFrame, px = -4, py = 295.67, ps = 2 / 3) {
  const p = plateStyle(F.profile);
  const [t1, t2] = plateTitleColors(p);
  const dan = plateDan(p);
  c.save();
  c.translate(px, py);
  c.scale(ps, ps);
  // 白い板
  oct(c, 5, 3, 321, 75, 11);
  c.fillStyle = '#f8fbfc';
  c.fill();
  // 称号の帯（上の角だけ斜め）
  c.beginPath();
  c.moveTo(16, 3); c.lineTo(315, 3); c.lineTo(326, 14); c.lineTo(326, 36); c.lineTo(5, 36); c.lineTo(5, 14);
  c.closePath();
  const g = c.createLinearGradient(5, 0, 326, 0);
  g.addColorStop(0, t2); g.addColorStop(0.5, t1); g.addColorStop(1, t2);
  c.fillStyle = g;
  c.fill();
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.4)';
  c.shadowBlur = 2;
  c.shadowOffsetY = 1;
  text(c, F.title, 194, 21, 17, '#fff', 'center', undefined, 244);
  c.restore();
  // 段位（1P の右。上は帯、下は板の下の端にくっつける）
  if (dan) {
    c.fillStyle = '#0a0d0f';
    c.fillRect(68, 36, 70, 42);
    const fr = DAN_FRAME[p.danFrame] ?? DAN_FRAME.gold;
    if (fr.length > 1) {
      const rg = c.createLinearGradient(68, 0, 138, 0);
      fr.forEach((col, i) => rg.addColorStop(i / (fr.length - 1), col));
      c.strokeStyle = rg;
    } else c.strokeStyle = fr[0];
    c.lineWidth = 3.5;
    c.strokeRect(69.75, 37.75, 66.5, 38.5);
    let ink: string | CanvasGradient = '#fff';
    if (p.danPass === 'gold') {
      // text() は字の左の真ん中を原点にして塗るので、縦は -10〜10
      const gg = c.createLinearGradient(0, -10, 0, 10);
      gg.addColorStop(0, '#fff3b0'); gg.addColorStop(1, '#e0a520');
      ink = gg;
    }
    text(c, dan, 103, 57, 18, ink, 'center', undefined, 62);
  }
  text(c, F.name, dan ? 232 : 197, 57, 22, '#0a0d0f', 'center', undefined, dan ? 168 : 240);
  // 1P（左の端で、帯と白い所にまたがる。上下は板とそろえ、右は四角）
  c.beginPath();
  c.moveTo(11, 3); c.lineTo(68, 3); c.lineTo(68, 78); c.lineTo(11, 78); c.lineTo(0, 67); c.lineTo(0, 14);
  c.closePath();
  const pn = F.pno ?? 1;
  const [p1, p2] = PNO_COL[(pn - 1) % PNO_COL.length];
  c.fillStyle = vgrad(c, 3, 78, p1, p2);
  c.fill();
  text(c, `${pn}P`, 34, 41, 27, '#fff');
  c.restore();
}
function drumFlash(c: CanvasRenderingContext2D, F: PlayFrame) {
  const last = new Map<string, (typeof F.fx.flashes)[number]>();
  for (const f of F.fx.flashes) {
    const k = f.kind + f.side;
    if ((last.get(k)?.t ?? -1e9) <= f.t) last.set(k, f);
  }
  // 叩いた面が光る（TNDE と同じ形・位置・時間: ドンは面、カッはふち。明るさ 8 から 20 ms ごとに 1 ずつ下がる）
  const cx = 207 + 60;
  for (const f of last.values()) {
    const lv = 8 - Math.floor((F.wall - f.t) / 20);
    if (lv <= 0 || F.wall < f.t) continue;
    c.save();
    c.beginPath();
    if (f.side === 'L') c.rect(150, 190, cx - 150, 170);
    else c.rect(cx, 190, 150, 170);
    c.clip();
    c.globalAlpha = Math.min(255, lv * 73) / 255;
    const ring = (g: number) => {
      c.beginPath();
      if (f.kind === 'don') c.ellipse(207 + 59.75, 205 + 49.5, 38.25 + g, 32.5 + g, 0, 0, Math.PI * 2);
      else {
        c.ellipse(207 + 59.75, 205 + 56.5, 51.75 + g, 50 + g, 0, 0, Math.PI * 2);
        c.ellipse(207 + 59.5, 205 + 50, Math.max(1, 35.5 - g), Math.max(1, 30.5 - g), 0, 0, Math.PI * 2);
      }
    };
    const col = f.kind === 'don' ? '247,71,39' : '27,230,213';
    // ふちを少しぼかす（外へ 2 段うすく）
    for (const [g, al] of [[4, 0.25], [2, 0.5], [0, 1]] as const) {
      ring(g);
      c.fillStyle = `rgba(${col},${al})`;
      c.fill('evenodd');
    }
    c.restore();
  }
}
function drawCombo(sk: AtelierSkin, c: CanvasRenderingContext2D, F: PlayFrame) {
  // コンボ（太鼓の上）
  const combo = F.game.stats.combo;
  if (combo >= 10) {
    const v = Math.min(12, Math.floor((F.wall - sk.comboAt) / 12));
    const pop = [0, 0.07, 0.15, 0.13, 0.1, 0.08, 0.06, 0.05, 0.04, 0.03, 0.02, 0.01, 0][Math.max(0, v)];
    const ds = String(combo);
    const size = ds.length >= 4 ? 40 : 50;
    c.save();
    c.translate(267, 273);
    c.scale(1, 1 + pop);
    text(c, ds, 0, -24, size, '#f4fdff', 'center', ['#0b1417', 7], 112);
    c.restore();
    textBaked(c, 'コンボ', 267, 286, 15, '#fff', 'center', ['#0b1417', 4]);
  }
}

// ---------- 音符を叩いたとき（TNDE と同じ形・時間） ----------

/** 判定枠が光る（TNDE: 20 ms ごと 15 コマで消えていく。良は黄、可は白。大音符は大きい） */
function hitGlow(c: CanvasRenderingContext2D, F: PlayFrame, jx: number) {
  for (const b of F.fx.bursts) {
    if (b.judge === 'bad') continue;
    const i = Math.floor((F.wall - b.t) / 20);
    if (i < 0 || i >= 15) continue;
    const R = b.big ? 55 : 37;
    const good = b.judge === 'good';
    // 塗りは 4 回だけなので、そのまま描く（まとめると 15 コマ分の絵が要る）
    c.save();
    c.translate(jx, NOTE_Y);
    paintHitGlow(c, i, R, good, b.big);
    c.restore();
  }
}
function paintHitGlow(c: CanvasRenderingContext2D, i: number, R: number, good: boolean, big: boolean) {
  const a = 1 - i / 15;
  const fill = good ? '246,222,0' : '246,248,246';
  const ring = good ? '214,120,0' : '210,214,212';
  c.save();
  c.globalAlpha = a;
  for (const [g, al] of [[3, 0.3], [1.5, 0.6], [0, 1]] as const) {
    c.beginPath();
    c.arc(0, 0, R - 2 + g, 0, Math.PI * 2);
    c.fillStyle = `rgba(${fill},${al})`;
    c.fill();
  }
  c.beginPath();
  c.arc(0, 0, R * 0.8, 0, Math.PI * 2);
  c.lineWidth = big ? 4 : 3;
  c.strokeStyle = `rgba(${ring},0.9)`;
  c.stroke();
  c.restore();
}
/** 火花の輪（TNDE: 25 ms ごと 5 コマ、足し算。良は赤と黄の色が外へ流れる 32 本、可は銀の 16 本。大音符は外にもう 1 周の点） */
const SPARK_COL = [[0, 1], [0.35, 0.85], [0.6, 0.65], [1, 0], [1, 0]];
function drawHits(c: CanvasRenderingContext2D, F: PlayFrame, jx: number) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (const b of F.fx.bursts) {
    if (b.judge === 'bad') continue;
    const ms = F.wall - b.t;
    const i = Math.floor(ms / 25);
    const good = b.judge === 'good';
    // 形が決まっているので、コマごとのまとめた絵を足し算で貼る（中も足し算で描くので、そのまま描くのと同じ）
    const sr = b.big ? 102 : 88;
    if (i >= 0 && i < 5) bake(c, `sp|${good ? 1 : 0}|${b.big ? 1 : 0}|${i}`, jx, NOTE_Y, [-sr, -sr, sr, sr], (g) => paintSparks(g, i, good, b.big), 4);
    // 大音符の良: 黄色い光の筋が 0.5 倍から広がる（10 ms ごと 10 コマ）
    const j = Math.floor(ms / 10);
    if (b.big && good && j >= 0 && j < 10) {
      c.save();
      c.translate(jx, NOTE_Y);
      paintRays(c, j);
      c.restore();
    }
  }
  c.restore();
}
function paintSparks(c: CanvasRenderingContext2D, i: number, good: boolean, big: boolean) {
  c.globalCompositeOperation = 'lighter';
  const n = good ? 32 : 16;
  const al = i === 4 ? 0.58 : 1;
  // 色: 内と外の色（良は黄↔赤が入れかわる、可は銀）
  const mixc = (t: number) => {
    if (!good) return `rgba(176,189,186,${al})`;
    const y = [246, 236, 8], r = [243, 12, 4];
    return `rgba(${y.map((q, k) => Math.round(q + (r[k] - q) * t)).join(',')},${al})`;
  };
  const [ti, to] = SPARK_COL[i];
  const g = c.createRadialGradient(0, 0, 37, 0, 0, 86);
  g.addColorStop(0, mixc(ti));
  g.addColorStop(1, mixc(to));
  c.fillStyle = g;
  for (let k = 0; k < n; k++) {
    const ang = (k / n) * Math.PI * 2 + Math.PI / n;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const P = (r: number, w: number) => [ca * r - sa * w, sa * r + ca * w] as const;
    c.beginPath();
    // しずく（細い先から太くなって丸く終わる）
    c.moveTo(...P(38, 0));
    c.lineTo(...P(66, 4.3));
    c.arc(ca * 70, sa * 70, 4.3, ang + Math.PI / 2, ang - Math.PI / 2, true);
    c.lineTo(...P(66, -4.3));
    c.closePath();
    c.fill();
    const dot = (r: number, rr: number) => {
      c.beginPath();
      c.arc(ca * r, sa * r, rr, 0, Math.PI * 2);
      c.fill();
    };
    dot(good ? 82 : 80, good ? 4.2 : 3.4);
    if (big) dot(good ? 95.5 : 92, good ? 4.6 : 3.6);
  }
}
function paintRays(c: CanvasRenderingContext2D, j: number) {
  c.globalCompositeOperation = 'lighter';
  const k = 0.5 + j * 0.05;
  c.fillStyle = 'rgba(255,240,40,0.95)';
  for (let q = 0; q < 32; q++) {
    const ang = (q / 32) * Math.PI * 2;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const r0 = 64.6 * k, r1 = 112 * k, rm = r0 + (r1 - r0) * 0.72, w = 2.2 * k;
    c.beginPath();
    c.moveTo(ca * r0, sa * r0);
    c.lineTo(ca * rm - sa * w, sa * rm + ca * w);
    c.lineTo(ca * r1, sa * r1);
    c.lineTo(ca * rm + sa * w, sa * rm - ca * w);
    c.closePath();
    c.fill();
  }
}

function drawFlyers(sk: AtelierSkin, c: CanvasRenderingContext2D, F: PlayFrame, jxc: number) {
  for (const f of F.fx.flyers) {
    const theta = 36 + (F.wall - f.t) / 4;
    if (theta < 36 || theta > 140) continue;
    const p = sk.flyPos(theta, jxc);
    const t = f.note.type;
    const big = t === 'bigDon' || t === 'bigKa';
    circBaked(c, p.x / K, p.y / K, big, t === 'don' || t === 'bigDon' ? COL.don : COL.ka, 2);
  }
}

/** 良・可・不可（金・白・灰の太い字に紺のふち。出るときに少し下へ動く） */
const JUDGE_COL: Record<string, [string, string, string]> = {
  good: ['#fff6b0', '#ffc21a', '#f08a00'],
  ok: ['#ffffff', '#f2f9fb', '#cfe9f2'],
  bad: ['#c9d4d8', '#9aabb2', '#6f8189'],
};
function drawJudge(c: CanvasRenderingContext2D, F: PlayFrame, jx: number) {
  const j = F.fx.judgeFx;
  if (!j) return;
  const ms = F.wall - j.t;
  if (ms < 0 || ms >= 300) return;
  const y = 150 + 19 * Math.min(1, ms / 83);
  bake(c, `jd|${j.judge}`, jx, y, [-72, -42, 72, 42], (g) => paintJudge(g, j.judge), 4);
}
function paintJudge(c: CanvasRenderingContext2D, judge: string) {
  const t = judge === 'good' ? '良' : judge === 'ok' ? '可' : '不可';
  const size = 52;
  const [a, b, d] = JUDGE_COL[judge] ?? JUDGE_COL.bad;
  const g = c.createLinearGradient(0, -size * 0.45, 0, size * 0.45);
  g.addColorStop(0, a);
  g.addColorStop(0.55, b);
  g.addColorStop(1, d);
  c.save();
  c.font = `${size}px ${FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.strokeStyle = '#0b2a33';
  c.lineWidth = 10;
  c.strokeText(t, 0, 0);
  c.strokeStyle = g;
  c.lineWidth = size * 0.045;
  c.strokeText(t, 0, 0);
  c.fillStyle = g;
  c.fillText(t, 0, 0);
  c.restore();
}

// ---------- ゴーゴー（TNDE と同じ形・動き: レーンが縦にひらく・判定枠の炎・下から噴き上がる光） ----------

const LX = 333, LY = 186, LW = 952, LH = 140, LC = LY + LH / 2;
/** TNDE の炎（7 コマ・360×370 の枠の真ん中が判定枠）の輪郭をなぞった線 */
const FIRE: number[][][] = [[[91.3,-82.3,106.7,-84.3,118,-81.7,130,-75,139.3,-74.3,143.3,-75.7,147.3,-79,150.7,-83.7,152.7,-91.7,151.3,-93,139.3,-91,127.3,-97,118,-97.7,104,-93,92,-85],[111.3,-73,109.3,-75,106.7,-74.3,102,-67,97.3,-62.3,92.7,-60.3,75.3,-59.7,64,-57.7,62.7,-60.3,68.7,-71,69.3,-82.3,74.7,-93,72.7,-95.7,64,-93,58.7,-87,55.3,-77.7,53.3,-75.7,51.3,-75.7,50,-79,53.3,-88.3,53.3,-101.7,58,-110.3,57.3,-113.7,54,-114.3,42.7,-110.3,38,-105.7,35.3,-100.3,32,-76.3,27.3,-70.3,19.3,-67,12,-65.7,-7.3,-66.3,-17.3,-63.7,-36.7,-53.7,-48.7,-40.3,-54,-30.3,-59.3,-15.7,-62,-1.7,-62,9.7,-59.3,19.7,-48,39,-40.7,46.3,-28.7,53,-20,56.3,-5.3,59,11.3,58.3,24.7,53.7,37.3,46.3,49.3,34.3,58,16.3,60,4.3,60,-24.3,61.3,-32.3,63.3,-36.3,67.3,-40.3,70.7,-41.7,94,-43,99.3,-44.3,107.3,-49,112.7,-58.3,113.3,-68.3]],[[110.7,-51,108.7,-53,96.7,-54.3,85.3,-59.7,76.7,-59,67.3,-51.7,64,-51.7,64,-54.3,68,-59,77.3,-62.3,80.7,-65,82.7,-70.3,82,-75,78.7,-75,70.7,-70.3,62.7,-69.7,51.3,-59,44,-56.3,31.3,-55.7,-6.7,-57,-22,-54.3,-34,-49,-46,-38.3,-54.7,-24.3,-60,-13,-62.7,6.3,-58,27,-54,34.3,-40.7,50.3,-25.3,57.7,-15.3,59,5.3,59,30.7,52.3,43.3,43.7,54.7,31.7,61.3,21.7,70.7,-7,71.3,-14.3,73.3,-19.7,73.3,-27,78.7,-39.7,82,-43.7,88,-47.7,106,-46.3,109.3,-48.3],[168,-104.3,166,-105,156.7,-99,138.7,-90.3,130,-81,129.3,-78.3,132,-75.7,144.7,-75,151.3,-77.7,160,-85.7,164.7,-92.3,168.7,-102.3]],[[80,-79,78,-81,75.3,-81,72.7,-77.7,69.3,-68.3,64,-63,56.7,-59.7,36.7,-57,26,-57,18.7,-59,-5.3,-59,-25.3,-54.3,-36.7,-47,-45.3,-38.3,-51.3,-29,-56,-19.7,-61.3,-3,-63.3,20.3,-60.7,32.3,-54,43,-45.3,50.3,-35.3,55.7,-18.7,61,-9.3,61.7,22,60.3,32.7,56.3,50.7,44.3,58.7,35,66.7,13.7,70,-1.7,71.3,-18.3,73.3,-24.3,82.7,-31,92.7,-33,95.3,-35.7,96,-47,95.3,-50.3,92,-51.7,84.7,-44.3,81.3,-43,70.7,-43,62.7,-39.7,60.7,-41,63.3,-45.7,80,-59,82,-65,82,-71.7]],[[92,-65.7,88.7,-67,78.7,-67,62,-63,57.3,-67,46,-67,27.3,-64.3,18.7,-61,2,-61.7,-14,-59,-35.3,-50.3,-51.3,-35,-56,-27.7,-62,-13.7,-64,-5,-64.7,11,-62,23.7,-58.7,29.7,-49.3,42.3,-42.7,48.3,-23.3,58.3,-9.3,61.7,5.3,63,24,61,34.7,56.3,44.7,46.3,50.7,34.3,53.3,15.7,53.3,1.7,57.3,-8.3,60.7,-11.7,65.3,-12.3,70.7,-15,74.7,-19.7,76.7,-26.3,76.7,-31.7,73.3,-45,92,-62.3]],[[109.3,-81.7,101.3,-82.3,94,-79,84,-69,75.3,-57,66.7,-54.3,62,-54.3,61.3,-56.3,69.3,-65,70,-69,66.7,-69.7,62.7,-67.7,47.3,-66.3,45.3,-67.7,44.7,-73.7,43.3,-75,40,-75,22.7,-65,18,-64.3,10.7,-59.7,-6.7,-59,-19.3,-56.3,-36.7,-48.3,-46,-41,-54.7,-31,-60.7,-21,-64,-10.3,-64.7,2.3,-62.7,15,-52.7,33.7,-40,45.7,-26,53,-16.7,55.7,-1.3,58.3,10,58.3,21.3,55.7,30.7,50.3,42.7,40.3,50,29,55.3,15,61.3,-15,66,-27,72,-32.3,78,-35.7,80.7,-35.7,82,-31,86,-29,92.7,-30.3,96.7,-35.7,96.7,-41,93.3,-43,92,-45.7,94,-48.3,100,-65,109.3,-77.7]],[[145.3,-78.3,142,-81,138.7,-80.3,133.3,-72.3,133.3,-70.3,139.3,-70.3,143.3,-73.7],[124.7,-91,120.7,-95.7,116,-98.3,108.7,-98.3,104,-95.7,95.3,-85,92.7,-87.7,87.3,-87.7,82.7,-85,75.3,-76.3,73.3,-70.3,74,-69,80.7,-69,89.3,-74.3,90.7,-73,90,-67.7,86,-58.3,81.3,-54.3,74,-51.7,67.3,-51.7,62.7,-55,60,-62.3,62,-71.7,68,-80.3,68,-82.3,63.3,-83,56,-79,46,-65.7,42.7,-63,36.7,-61,30,-61,28,-62.3,28,-66.3,30.7,-69.7,39.3,-75.7,43.3,-81.7,42.7,-84.3,39.3,-84.3,33.3,-81,25.3,-79.7,20,-77,15.3,-71.7,14.7,-69,11.3,-66.3,-8.7,-64.3,-18,-61.7,-31.3,-55.7,-42,-47,-50,-37.7,-55.3,-29.7,-63.3,-11,-65.3,-1,-65.3,12.3,-62.7,22.3,-55.3,36.3,-50,42.3,-38,50.3,-20.7,58.3,-2,63.7,16,63.7,24,61,32,56.3,40.7,49.7,48,39.7,56.7,18.3,62,0.3,62.7,-7.7,66.7,-15,71.3,-15,76.7,-18.3,80.7,-26.3,80.7,-28.3,78,-31.7,83.3,-33.7,99.3,-33.7,106.7,-40.3,109.3,-45,109.3,-51.7,102.7,-70.3,104,-78.3,111.3,-85.7,118,-85.7,124,-83.7,125.3,-85]],[[98,-74.3,82.7,-80.3,68,-80.3,54,-74.3,41.3,-59.7,34,-59,30.7,-63.7,30.7,-67,32.7,-71,39.3,-77,53.3,-83.7,54.7,-86.3,52,-88.3,40,-87.7,26,-82.3,12.7,-69.7,2,-62.3,-19.3,-56.3,-29.3,-51.7,-43.3,-37,-51.3,-22.3,-56.7,-7.7,-58.7,3.7,-56.7,17.7,-48,34.3,-39.3,42.3,-25.3,50.3,-2.7,55.7,22,55.7,28,53.7,39.3,47,47.3,39,53.3,22.3,56,9,56,-5.7,60.7,-20.3,60.7,-24.3,57.3,-26.3,57.3,-28.3,66,-34.3,72.7,-35.7,78,-38.3,84,-45.7,84,-49.7,82.7,-51,75.3,-51.7,72.7,-55,72.7,-57.7,74.7,-61.7,82,-67,100,-69.7,100.7,-71],[92.7,-100.3,85.3,-101,81.3,-99,71.3,-89,71.3,-87,74.7,-85.7,80,-85.7,84.7,-88.3,92.7,-97.7],[136.7,-101,130,-101,124,-99,118,-95.7,111.3,-89,103.3,-73,100,-62.3,90,-45,90.7,-43,103.3,-49,116,-60.3,125.3,-80.3,130,-85.7,136,-89.7,137.3,-92.3]]];
/** 炎は出るときに一度大きくなってから戻る（TNDE と同じ 18 ms ごと） */
const FIRE_POP = [0.8, 1.2, 1.7, 2.5, 2.3, 2.2, 2.0, 1.8, 1.7, 1.6, 1.6, 1.5, 1.5, 1.4, 1.3, 1.2, 1.1, 1.0];
/** 噴き上がる光の位置（下の真ん中）と傾き。TNDE と同じ */
const SPLASH_AT: [number, number, number][] = [[80, 740, -0.2793], [300, 730, -0.1396], [520, 720, 0], [760, 720, 0], [980, 730, 0.1396], [1160, 740, 0.2793]];

function smoothPath(c: CanvasRenderingContext2D, p: number[]) {
  const n = p.length / 2;
  const mx = (i: number) => (p[(i % n) * 2] + p[((i + 1) % n) * 2]) / 2;
  const my = (i: number) => (p[(i % n) * 2 + 1] + p[((i + 1) % n) * 2 + 1]) / 2;
  c.moveTo(mx(0), my(0));
  for (let i = 1; i <= n; i++) c.quadraticCurveTo(p[(i % n) * 2], p[(i % n) * 2 + 1], mx(i), my(i));
  c.closePath();
}
function gogoLane(c: CanvasRenderingContext2D, wall: number, gogoAt: number, _jx: number) {
  // 縦にひらく（18 ms ごと: 0.2 → 0.4 → 0.6 → 0.8 → 1）
  const st = Math.floor((wall - gogoAt) / 18);
  const ky = st <= 4 ? 0.2 : st <= 5 ? 0.4 : st <= 6 ? 0.6 : st <= 8 ? 0.8 : 1;
  const g = c.createLinearGradient(LX, 0, LX + LW, 0);
  const pink = '255,80,155';
  g.addColorStop(0, 'rgba(255,0,0,0.16)');
  g.addColorStop(0.45, 'rgba(255,0,0,0.27)');
  g.addColorStop(0.55, 'rgba(255,30,60,0.31)');
  g.addColorStop(0.75, `rgba(${pink},0.39)`);
  g.addColorStop(0.85, `rgba(${pink},0.27)`);
  g.addColorStop(1, `rgba(${pink},0)`);
  c.fillStyle = g;
  c.fillRect(LX, LC - (LH / 2) * ky, LW, LH * ky);
}
function gogoJudge(c: CanvasRenderingContext2D, wall: number, gogoAt: number, jx: number) {
  const st = Math.floor((wall - gogoAt) / 18);
  const k = st < 0 ? 0 : st < FIRE_POP.length ? FIRE_POP[st] : 1;
  if (k <= 0) return;
  const f = Math.floor(wall / 50) % 7;
  // 大きさが 1 に戻ってからは、コマごとのまとめた絵を貼る（出てすぐの大きさが変わる間はそのまま描く）
  if (k === 1) return bake(c, `fire|${f}`, jx, NOTE_Y, fireBox(), (g) => paintFire(g, f), 4);
  c.save();
  c.translate(jx, NOTE_Y);
  c.scale(k, k);
  paintFire(c, f);
  c.restore();
}
function paintFire(c: CanvasRenderingContext2D, f: number) {
  c.beginPath();
  for (const p of FIRE[f]) smoothPath(c, p);
  c.fillStyle = '#e77a34';
  c.fill();
}
let fireB: Box | null = null;
function fireBox(): Box {
  if (fireB) return fireB;
  const b: Box = [0, 0, 0, 0];
  for (const fr of FIRE) for (const p of fr) for (let i = 0; i < p.length; i += 2) {
    b[0] = Math.min(b[0], p[i]); b[2] = Math.max(b[2], p[i]);
    b[1] = Math.min(b[1], p[i + 1]); b[3] = Math.max(b[3], p[i + 1]);
  }
  return (fireB = [b[0] - 2, b[1] - 2, b[2] + 2, b[3] + 2]);
}
/**
 * 噴き上がる光の 30 コマ（TNDE の絵から取り出した形）。
 * SPLASH_COL: コマごとに 3 段の明るさ × 23 行（20 ごと）の左右の端（255 = 無し）
 * SPLASH_STAR: 星 1 つが 4 バイト（x・y/2・大きさ×20・明るさ）、コマごとの数が SPLASH_N
 */
const b64 = (t: string) => Uint8Array.from(atob(t), (ch) => ch.charCodeAt(0));
const SPLASH_COL = b64('/////////////////////////////////////15rSYFIjU+cTZ5MlVWSWYplff///////////////////////////////////////1R0U4FbkliVVYpfiGOB//////////////////////////////////////////9eal1uZIhhjF6BZ39teP//////////////////////////Zp9jjFyNS5BVnVeoUadKpEWfRphJk1SLWIpnev///////////////////////22Ea4RqhVNrepFioFyfV5tPklGLU4pegWCB////////////////////////////////////////bZhllmGSV4lagVyBaHdpeP///////////////3uJao1mtEuqUKJamVOtWK9OqUSnPKE/pj+iQaJFnU6aWI3//////////////////3KFcIFUnmyUaJBcomCnWJ9NnEWWSZ1KlkyXUZBZkGOC////////////////////////iJD/////Z4tolmKPVpNNjVKUU4tWjVyGYodteP//////////g4VsjEGFRrBXszmlRapEtEKjOq01pjepPaU9pD6gQ5pKlFKLX4L/////////////dX///5GdYaFDm1KdTqtKmE2kPZxAoEibSJpIk0+NV4lcgWh6/////////////////////4uOZXRcfluGV35amEeSToxRkVOQUYlZhGCAZXn/////////////bpA9enO+TLkxm0OrQLdDnDKpMaw6qjubO5s7nT2gQp9JmlCVV4xYif///////////////12sUo9MikeuS5JBnzmbSZlEkUWQRo9IlU+TV49biWKDZH3//////////////////2Vvb31QhFaDT45akFSNTIdOh0+EUYxaiWGFZIBqev///////3GNb3d2pkm8KaA2ozq4PpgupiutNawzmD2cQKM+pTunPKc/pEOfSpdRkP///////////////1aQQJNCrEaNQ5k1mD2OO49Hkk2ZS5tFnEacTJhOk1aKYIH/////////////////////ZH5Pe02JUI1Ig0WGUIhWkFWRTpJQk1aPV4lhf2x1/////3J7//9fqDyqLZw7tjmbMqcopy2xO6FCqkCkP6Y/pkClQKNDoEecT5VghP////////////9RWjuTRJ1BhkGfMZc1lUSXTKFJmkmcSptMmkqXUJRSkVqLa3n//////////////////2p8SnlShVqFQ4JPjFaIUZJTk1WSVZFSjVqKW4hkgf//////////e4NBwyupMp83uzGuKKgrrzmxP6w5qz2tO6s6qzurPahBpEefTpZWj/////////////9PnT2RQY9BnzGbOaFBoUqiQaJHpEWgRqFGoUmcTZhUk1qIYYT///////////////9rdWOBTJFWhkaVSZBWl1GaUJtOlk+YTphSkleOXYllfWp7////////TE0+qSalNbIysymgJak2tDeuNq86rD6uPKg7qDyoPqZCo0aeTJdaif////////////9WmT+fQZE/lzGaPqdApEKnQ6JJpEidRZxHnkmaTZhTkFeMZ3z///////////////9me0uDUI1ViUeZS5pQnlCZUpZRk0+TUZRTkFeOXYVhg///////////e4crpyukO7MrtSasLbA4tjSyP7M6pTynO6o5qzupPaZApESgSppRk/////////////9YnESUQ6FBozunS6Q/qkyoRZtInEeeQ6BGnUqaTJlRlFaPXof/////////////aHRofVN3aYFEnl6VVJlVh0+TUpRQlEyXT5RUkVWQW4tfhml7////////aaYjqjefOLAkrymqNbIwtj+1RKQ4qDqqPa08qzuqPKdAokadTpRYi///////////WKFIfkelR507nz+gO61Ml02cQZ9Fn0ijSJ9Gn0ebTZZUkFmIY3//////////////bnP/////THtdkVl8VoVVlE+XUJVSmlKVTpVQkVmMX4Vif250/////36ERq0qoj2tO6Qwry2tM7hGujerO6RGoUimRaVCpEChQJ9CnUabS5hQlP//////////a3hbgk+KQpBAoUOrVKRPpE6bT5ZRm0+bT5hKlUuTTJFSj1aNXYf///////////////9weWx7bIdhhWOZWZxXk1uOWpJYklmNVYtWiFWIXIVfhWp6/////2RrYaxOkT6xPaY0rziuMrw3q0GjRZ9KmUufSqJLnEieR6FJn1CZV49hg///////////bn5if1CKRKJEoEiXVZ1NlU6WUY1TlVOWVJJTkFKXVJNejGCGa3j/////////////////////bYlrgoGNXYRziVp/XIxbjV2JXIZbjl2JZ4Jofv///////1xub6NLrkGwO6Y7qzqwML0znUWeSI5Wk0yWS6RKoUSeSJ9VkV6NWpBdiv//////////b3Jph///Wn9FoF6lVYtOf196eIhVjVScVZdNkFOUYIZpgmOGZoH//////////////////////////2Rpa3L/////X4Bck12NV4ZdiWx8c3hsfG95////////c4ZXelawPKI/rzyzL71GmUuPTZdMq06YUpBjgmmFZYVmiGaRZYf///////////////9wgv//TJlLqE+OWXlmhFeCVJ5Xj1uF//////////9viWx//////////////////////////////////////2x4YoJpe///////////////////////////eYJrc0iUOaBClz21LrlPl0SlRa1kj3KB//+HjHqc//////////9tev//////////////////aXpQgF18aH9ilk+AcXf///////+Dk////////////////////////////////////////////////////////////////////////////////////////0SWQJ8+mz21L7RQfkiucHqDiomOg6L/////////////////////////////////////W3lgf3CTbnRlef///////5CX//////////////////////////////////////////////////////////////////////////////////////////9FlmeGVIFDu0C8UpJNtGp1//+HmZKl/////////////////////////////////////21u////////bHn//////////////////////////////////////////////////////////////////////////////////////////////////////////2eFV4FFwkGDWIFPfv//ipaYo////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////2aCXaNPh0iBVX//////jZf//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////2SAZYNVgGWBYnz//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////2aB//9WWmh//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////2l8/////2t8/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////2x1/////3B4////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////');
const SPLASH_STAR = b64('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');
const SPLASH_N = [31,63,72,79,102,120,102,120,120,120,120,120,120,120,120,120,120,120,120,120,120,120,120,120,117,94,73,48,36,31];
const SPLASH_FROM = SPLASH_N.reduce<number[]>((a, n) => (a.push(a[a.length - 1] + n), a), [0]);
const SPLASH_LV: [number, string][] = [[0.22, '255,228,130'], [0.32, '255,244,185'], [0.62, '255,255,238']];

function splashFrame(c: CanvasRenderingContext2D, i: number) {
  // 光の柱: 明るさの段ごとに、少し広げた形を重ねてぼかす
  for (let li = 0; li < 3; li++) {
    const base = (i * 3 + li) * 46;
    const L: [number, number][] = [], R: [number, number][] = [];
    for (let r = 0; r < 23; r++) {
      const x0 = SPLASH_COL[base + r * 2], x1 = SPLASH_COL[base + r * 2 + 1];
      if (x0 === 255) continue;
      L.push([x0 - 115, r * 20 + 10 - 460]);
      R.push([x1 - 115, r * 20 + 10 - 460]);
    }
    if (L.length < 2) continue;
    const [al, rgb] = SPLASH_LV[li];
    for (const [e, k] of [[6, 0.3], [3, 0.5], [0, 0.8]] as const) {
      c.beginPath();
      c.moveTo(L[0][0] - e, L[0][1] - e);
      for (const [x, y] of L) c.lineTo(x - e, y);
      c.lineTo(L[L.length - 1][0] - e, L[L.length - 1][1] + e);
      for (let q = R.length - 1; q >= 0; q--) c.lineTo(R[q][0] + e, R[q][1] + (q === R.length - 1 ? e : 0));
      c.lineTo(R[0][0] + e, R[0][1] - e);
      c.closePath();
      c.fillStyle = `rgba(${rgb},${al * k})`;
      c.fill();
    }
  }
  // 星
  for (let q = SPLASH_FROM[i]; q < SPLASH_FROM[i + 1]; q++) {
    const o = q * 4;
    const x = SPLASH_STAR[o] - 115, y = SPLASH_STAR[o + 1] * 2 - 460;
    const r = 1.2 + (SPLASH_STAR[o + 2] / 20) * 1.1, b = SPLASH_STAR[o + 3] / 255;
    c.fillStyle = `rgba(255,232,130,${b * 0.35})`;
    sparkle(c, x, y, r * 1.9);
    c.fillStyle = `rgba(255,253,228,${b})`;
    sparkle(c, x, y, r);
  }
}
function sparkle(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const w = r * 0.24;
  c.beginPath();
  c.moveTo(x, y - r); c.lineTo(x + w, y - w); c.lineTo(x + r, y); c.lineTo(x + w, y + w);
  c.lineTo(x, y + r); c.lineTo(x - w, y + w); c.lineTo(x - r, y); c.lineTo(x - w, y - w);
  c.closePath();
  c.fill();
}
/**
 * 下から噴き上がる光（TNDE と同じ: 30 ms ごとに 30 コマ、6 か所、足し算で重ねる）。
 * 1 か所分のコマを 1 枚の絵にして（中も足し算）、6 か所に足し算で貼る。絵は今のコマの 1 枚だけ持つ
 */
const splash = new Map<string, { cv: HTMLCanvasElement }>();
let splashB: Box | null = null;
function splashBox(): Box {
  if (splashB) return splashB;
  let x0 = 0, y0 = 0, x1 = 0, y1 = 0;
  const add = (x: number, y: number, r: number) => {
    x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r);
    y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r);
  };
  for (let base = 0; base + 1 < SPLASH_COL.length; base += 2) {
    const r = (base >> 1) % 23;
    if (SPLASH_COL[base] === 255) continue;
    add(SPLASH_COL[base] - 115, r * 20 + 10 - 460, 7);
    add(SPLASH_COL[base + 1] - 115, r * 20 + 10 - 460, 7);
  }
  for (let o = 0; o + 3 < SPLASH_STAR.length; o += 4) add(SPLASH_STAR[o] - 115, SPLASH_STAR[o + 1] * 2 - 460, (1.2 + (SPLASH_STAR[o + 2] / 20) * 1.1) * 1.9 + 1);
  return (splashB = [Math.floor(x0) - 2, Math.floor(y0) - 2, Math.ceil(x1) + 2, Math.ceil(y1) + 2]);
}
function splashImage(c: CanvasRenderingContext2D, i: number) {
  const m = c.getTransform();
  const q = Math.hypot(m.a, m.b);
  const key = `${i}|${q.toFixed(4)}`;
  const e = splash.get(key);
  if (e) return { cv: e.cv, q };
  const [x0, y0, x1, y1] = splashBox();
  const W = Math.ceil((x1 - x0) * q), H = Math.ceil((y1 - y0) * q);
  if (!(W > 0 && H > 0) || W * H > budget / 2) return null;
  // 前のコマの絵を使い回す
  let cv: HTMLCanvasElement | undefined;
  for (const o of splash.values()) cv = o.cv;
  splash.clear();
  cv ??= document.createElement('canvas');
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d');
  if (!g) { cv.width = cv.height = 0; return null; }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W, H);
  g.setTransform(q, 0, 0, q, -x0 * q, -y0 * q);
  g.globalCompositeOperation = 'lighter';
  splashFrame(g, i);
  splash.set(key, { cv });
  return { cv, q };
}
function gogoSplash(c: CanvasRenderingContext2D, wall: number, gogoAt: number, _jx: number) {
  const i = Math.floor((wall - gogoAt) / 30);
  if (i < 0 || i >= 30) {
    // 終わったら絵を手放す
    for (const o of splash.values()) o.cv.width = o.cv.height = 0;
    splash.clear();
    return;
  }
  const im = splashImage(c, i);
  const [bx, by] = splashBox();
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (const [x0, y0, rot] of SPLASH_AT) {
    c.save();
    c.translate(x0, y0);
    c.rotate(rot);
    if (im) c.drawImage(im.cv, bx, by, im.cv.width / im.q, im.cv.height / im.q);
    else splashFrame(c, i);
    c.restore();
  }
  c.restore();
}
