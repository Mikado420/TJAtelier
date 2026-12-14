// アトリエ スキンのプレイ画面。位置と大きさは TNDE と同じ（1280×720 の座標で描いて 1.5 倍）、絵はすべて図形で描く
import { CLEAR_LINE, type Game } from '../engine/game';
import type { Note } from '../chart/types';
import type { TndeFrame, PlayMods } from './tnde';

const K = 1.5;
const LANE_X0 = 333;
const NOTE_Y = 257;
const LABEL_Y = 339;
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

const EDGE = { c: '#0b2a33', w: 0.5, inner: 1, at: -1e9 };
function edge() {
  const now = performance.now();
  if (now - EDGE.at > 500) {
    EDGE.at = now;
    const cs = getComputedStyle(document.body);
    EDGE.c = cs.getPropertyValue('--at-edge').trim() || '#000';
    const w = parseFloat(cs.getPropertyValue('--at-ew'));
    EDGE.w = Number.isFinite(w) ? w : 1;
    const i = parseFloat(cs.getPropertyValue('--at-inner'));
    EDGE.inner = Number.isFinite(i) ? i : 1;
  }
  return EDGE;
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
/** SVG は描くたびに読み直すと重いので、今の細かさで 1 度だけ絵にしておく */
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
let fontsAsked = false;
function loadFonts() {
  if (fontsAsked) return;
  fontsAsked = true;
  try {
    const ff = new FontFace('Atelier ACS', `url(${new URL('fonts/ACSFONT00000001.otf', document.baseURI).href})`, { unicodeRange: 'U+30-39,U+41-5A,U+61-7A' });
    document.fonts.add(ff);
    void ff.load().catch(() => {});
    void document.fonts.load(`20px 'Makinas 4 Flat'`).catch(() => {});
  } catch { /* 字が無くても描ける */ }
}
/** アトリエの絵を先に読み込む */
export function preloadAtelier() {
  loadFonts();
  pic('bg.svg');
  pic('drum.svg');
}

const ALNUM = /[0-9A-Za-z\s]/;
const KANJI = /[㐀-鿿豈-﫿]/;
/**
 * 字を書く（英数字は ACS、ほかは Makinas）。Makinas の字は細いので同じ色の縁で太くする（かな・記号は字の大きさの 4.1%、漢字は 2.2%）。
 * edge = 外側の縁（色・太さ）
 */
function text(c: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, fill: string, align: 'left' | 'center' | 'right' = 'center', edge?: [string, number], maxW = Infinity) {
  if (!s) return;
  c.save();
  c.font = `${size}px ${FONT}`;
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.lineJoin = 'round';
  let w = c.measureText(s).width;
  const kx = w > maxW ? maxW / w : 1;
  w *= kx;
  const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  c.translate(x0, y);
  c.scale(kx, 1);
  const parts: [string, number, number][] = [];
  let pos = 0;
  for (const ch of s) {
    const t = ALNUM.test(ch) ? 0 : KANJI.test(ch) ? 0.022 : 0.041;
    const cw = c.measureText(ch).width;
    if (t > 0) parts.push([ch, pos, t * size]);
    pos += cw;
  }
  if (edge) {
    c.strokeStyle = edge[0];
    c.lineWidth = edge[1];
    c.strokeText(s, 0, 0);
    for (const [ch, px, t] of parts) {
      c.lineWidth = edge[1] + t;
      c.strokeText(ch, px, 0);
    }
  }
  c.strokeStyle = fill;
  for (const [ch, px, t] of parts) {
    c.lineWidth = t;
    c.strokeText(ch, px, 0);
  }
  c.fillStyle = fill;
  c.fillText(s, 0, 0);
  c.restore();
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
function rollNote(c: CanvasRenderingContext2D, x: number, ex: number, y: number, big: boolean, col: string) {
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
  circ(c, x, y, big, col);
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

function modIcon(c: CanvasRenderingContext2D, kind: string, x: number, y: number, S: number, lab = '') {
  const cols: Record<string, [string, string]> = {
    speed: ['#ffd23a', '#e0a000'], doron: ['#4aa8ff', '#1d5fb8'], kima: ['#a46cf0', '#6a3cc0'], deta: ['#a46cf0', '#6a3cc0'], auto: ['#e6f1f4', '#9fbcc4'],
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
    c.lineWidth = 1.68 * s;
    c.strokeStyle = '#000';
    c.stroke();
    c.fillStyle = '#fff';
    c.fill();
    text(c, lab, x + S - 3.6 * s, cy, 9.12 * s, '#fff', 'right', ['#000', 2 * s]);
  } else if (kind === 'doron') {
    const pts = [[12, 3.8], [14, 10], [20.2, 12], [14, 14], [12, 20.2], [10, 14], [3.8, 12], [10, 10]];
    c.beginPath();
    pts.forEach(([px, py], k) => (k ? c.lineTo(x + px * s, y + py * s) : c.moveTo(x + px * s, y + py * s)));
    c.closePath();
    c.lineWidth = 2 * s;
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
  } else if (kind === 'auto') text(c, 'オート', cx, cy, 6.48 * s, '#0c1518', 'center', ['#fff', 2 * s]);
  else text(c, kind === 'kima' ? '？' : '？？', cx, cy, (kind === 'kima' ? 12 : 9) * s, '#fff', 'center', ['#000', 2 * s]);
}
function drawMods(c: CanvasRenderingContext2D, m: PlayMods | null | undefined) {
  if (!m) return;
  const list: [string, string][] = [];
  if (MOD_SPEEDS.some((v) => Math.abs(v - m.speed) < 0.001) && Math.abs(m.speed - 1) > 0.001) list.push(['speed', m.speed.toFixed(1)]);
  if (m.doron) list.push(['doron', '']);
  if (m.mirror) list.push(['mirror', '']);
  if (m.random === 'kimagure') list.push(['kima', '']);
  if (m.random === 'detarame') list.push(['deta', '']);
  if (m.auto) list.push(['auto', '']);
  list.forEach(([k, lab], i) => modIcon(c, k, 102 + (i % 3) * 29, 233 + Math.floor(i / 3) * 29, 24, lab));
}

// ---------- プレイ画面 ----------

type Skin = {
  shownScore: number;
  comboAt: number;
  rollLevel(wall: number): number;
  visFor(F: TndeFrame): { notes: { at(t: number): number[] }; bars: { at(t: number): number[] } } | null;
  label(game: Game, n: Note, base: (n: Note) => string | undefined): string | undefined;
  flyPos(theta: number, jx: number): { x: number; y: number };
  drawRoll(c: CanvasRenderingContext2D, F: TndeFrame): void;
  drawEndFx(c: CanvasRenderingContext2D, F: TndeFrame): void;
};

export function drawAtelier(skin: unknown, c: CanvasRenderingContext2D, F: TndeFrame, jx: number, gogo: boolean) {
  const sk = skin as Skin;
  loadFonts();
  const all = !F.laneOnly;
  const st = F.game.stats;
  c.save();
  c.scale(K, K);
  if (all && !F.bgMode) {
    const bg = raster(c, 'bg.svg', 1280, 720);
    if (bg) c.drawImage(bg, 0, 0, 1280, 720);
    else { c.fillStyle = '#050b0c'; c.fillRect(0, 0, 1280, 720); }
  }
  if (all) drawTitle(c, F);
  if (all) drawGauge(c, st.gauge, F.wall);
  drawLane(c, F, gogo, jx / K);
  drawNotes(sk, c, F, jx);
  drawPanel(sk, c, F);
  drawHits(c, F, jx / K);
  if (all) drawFlyers(sk, c, F, jx);
  c.restore();
  sk.drawEndFx(c, F);
  sk.drawRoll(c, F);
  c.save();
  c.scale(K, K);
  drawJudge(c, F, jx / K);
  c.restore();
}

function drawTitle(c: CanvasRenderingContext2D, F: TndeFrame) {
  const t = F.info.sub && !F.info.sub.startsWith('--') ? F.info.title : F.info.title;
  c.save();
  c.shadowColor = '#000';
  c.shadowOffsetY = 2;
  text(c, t, 1250, 39, 34, '#fff', 'right', undefined, 700);
  c.restore();
  const g = F.info.folder?.name ?? F.info.genre ?? '';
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

function drawGauge(c: CanvasRenderingContext2D, gauge: number, wall: number) {
  c.beginPath();
  c.moveTo(485, 191); c.lineTo(485, 160); c.lineTo(1038, 160); c.lineTo(1062, 136); c.lineTo(1285, 136); c.lineTo(1285, 191);
  c.closePath();
  c.fillStyle = '#0c1518';
  c.fill();
  const E = edge();
  c.lineWidth = 3 * E.w;
  c.strokeStyle = E.c;
  if (E.w > 0) c.stroke();
  const lit = Math.floor(gauge / 2);
  const full = gauge >= 100;
  const glow = full ? 0.5 + 0.5 * Math.sin(wall / 120) : 0;
  for (let i = 0; i < 39; i++) {
    c.fillStyle = i < lit ? '#f2442b' : '#5a1612';
    c.fillRect(494 + 14 * i, 166, 12, 22);
    c.lineWidth = 1;
    c.strokeStyle = E.c;
    c.strokeRect(494.5 + 14 * i, 166.5, 11, 21);
  }
  for (let k = 0; k < 11; k++) {
    const i = 39 + k;
    const x = 1040.5 + 14 * k;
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
  c.save();
  c.shadowColor = '#000';
  c.shadowOffsetY = 1;
  text(c, 'クリア', 1089, 156, 15, gauge >= CLEAR_LINE ? '#3a2a00' : '#e8c15a');
  c.restore();
  text(c, '魂', 1224, 165, 58, gauge >= CLEAR_LINE ? '#8fe7ff' : '#4aaac4', 'center', ['#000', 2]);
}

const BRANCH_TINT = ['', 'rgba(42,179,176,0.22)', 'rgba(164,108,240,0.24)'];
function drawLane(c: CanvasRenderingContext2D, F: TndeFrame, gogo: boolean, jx: number) {
  const lp = c.createLinearGradient(-5, 0, 333, 0);
  lp.addColorStop(0, '#126075');
  lp.addColorStop(1, '#0e3f4c');
  c.fillStyle = lp;
  c.fillRect(-5, 184, 338, 174);
  c.save();
  if (F.bgMode === 'full') c.globalAlpha = 0.82;
  c.fillStyle = vgrad(c, 186, 326, '#142327', '#0b1417');
  c.fillRect(333, 186, 952, 140);
  const br = F.branch;
  if (br) {
    if (br.p < 1 && BRANCH_TINT[br.from]) { c.fillStyle = BRANCH_TINT[br.from]; c.globalAlpha *= 1; c.fillRect(333, 186, 952, 140); }
    if (br.p > 0 && BRANCH_TINT[br.cur]) {
      c.save();
      c.globalAlpha *= br.p;
      c.fillStyle = BRANCH_TINT[br.cur];
      c.fillRect(333, 186, 952, 140);
      c.restore();
    }
  }
  if (gogo) {
    const g = c.createLinearGradient(0, 186, 0, 326);
    g.addColorStop(0, 'rgba(246,180,0,0.28)');
    g.addColorStop(0.5, 'rgba(246,180,0,0.08)');
    g.addColorStop(1, 'rgba(246,180,0,0.28)');
    c.fillStyle = g;
    c.fillRect(333, 186, 952, 140);
  }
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
    c.fillRect(333, 186, 952, 140);
    c.restore();
  };
  flash(COL.don, don);
  flash(COL.ka, ka);
  flash('#ffd23a', hit);
  c.fillStyle = '#132024';
  c.fillRect(333, 326, 952, 26);
  const E = edge();
  c.strokeStyle = E.c;
  if (E.w > 0) {
    c.lineWidth = 6 * E.w;
    c.beginPath();
    c.moveTo(-5, 184 + 3 * E.w); c.lineTo(333, 184 + 3 * E.w);
    c.moveTo(333, 186 + 3 * E.w); c.lineTo(1285, 186 + 3 * E.w);
    c.moveTo(-5, 358 - 3 * E.w); c.lineTo(1285, 358 - 3 * E.w);
    c.stroke();
  }
  if (E.w > 0 && E.inner) {
    c.lineWidth = 5 * E.w;
    c.beginPath();
    c.moveTo(330.5, 184); c.lineTo(330.5, 358);
    c.stroke();
    c.lineWidth = 2 * E.w;
    c.beginPath();
    c.moveTo(333, 326); c.lineTo(1285, 326);
    c.stroke();
  }
  // 判定枠（TNDE と同じ形: 大音符の輪・小音符の輪・中の円。色は青と黒、光は無し）
  c.beginPath();
  c.arc(jx, NOTE_Y, 51.5, 0, Math.PI * 2);
  c.lineWidth = 3;
  c.strokeStyle = '#2b6878';
  c.stroke();
  c.beginPath();
  c.arc(jx, NOTE_Y, 34, 0, Math.PI * 2);
  c.lineWidth = 3.5;
  c.strokeStyle = 'rgba(143,231,255,0.73)';
  c.stroke();
  c.beginPath();
  c.arc(jx, NOTE_Y, 26, 0, Math.PI * 2);
  c.fillStyle = '#0b1417';
  c.fill();
}

function drawNotes(sk: Skin, c: CanvasRenderingContext2D, F: TndeFrame, jxc: number) {
  const { game, now, wall } = F;
  const lv = sk.visFor(F);
  const T_Q = 1424 / 4;
  const X = (t: number, b: number | undefined, n: { bpm: number; scroll: number }) => (jxc + F.adv(t, b, n) * T_Q) / K;
  const Y = (t: number, b: number | undefined, n: { bpm: number; scrollY?: number }) => (n.scrollY ? (F.advY(t, b, n) * T_Q) / K : 0);
  c.save();
  c.beginPath();
  c.rect(LANE_X0, 0, 1280 - LANE_X0, 720);
  c.clip();
  const bars = F.course.bars;
  const barIdx = lv ? lv.bars.at(now) : null;
  const nb = barIdx ? barIdx.length : bars.length;
  for (let j = 0; j < nb; j++) {
    const b = bars[barIdx ? barIdx[j] : j];
    const x = X(b.time, b.beat, b);
    if (x < LANE_X0 || x > 1280) continue;
    const dy = Y(b.time, b.beat, b);
    c.fillStyle = b.branch ? '#ffd400' : 'rgba(255,255,255,0.33)';
    c.fillRect(x - 1, 194 + dy, 2, 126);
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
    if (Math.max(x, endX) < LANE_X0 - 200 || x > 1280 + 140) continue;
    const y = NOTE_Y + Y(n.time, n.beat, n);
    if (n.type === 'balloon') {
      if (s.done && s.count >= (n.hits ?? 5)) continue;
      if (now >= (n.endTime ?? n.time)) continue;
      if (now >= n.time && s.count > 0) continue;
      if (now >= n.time) x = jxc / K;
      if (!F.doron) balloonNote(c, x, y);
      labels.push(['ふうせん', x, y]);
    } else if (n.type === 'roll' || n.type === 'bigRoll') {
      const big = n.type === 'bigRoll';
      const hitting = now >= n.time && now <= (n.endTime ?? n.time);
      const col = hitting ? mix(COL.roll, COL.don, Math.min(1, sk.rollLevel(wall) / 100)) : COL.roll;
      if (!F.doron) rollNote(c, x, endX, y, big, col);
      labels.push([big ? '連打(大)' : '連打', x, y]);
    } else {
      const big = n.type === 'bigDon' || n.type === 'bigKa';
      if (!F.doron) circ(c, x, y, big, n.type === 'don' || n.type === 'bigDon' ? COL.don : COL.ka);
      const l = sk.label(game, n, F.labels);
      if (l) labels.push([big ? (n.type === 'bigDon' ? 'ドン(大)' : 'カッ(大)') : l, x, y]);
    }
  }
  c.restore();
  c.save();
  c.beginPath();
  c.rect(LANE_X0, 326, 1280 - LANE_X0, 28);
  c.clip();
  for (const [l, x, y] of labels) text(c, l, x, LABEL_Y + (y - NOTE_Y), 17, '#dfeef2');
  c.restore();
}

function drawPanel(sk: Skin, c: CanvasRenderingContext2D, F: TndeFrame) {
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
  text(c, String(Math.max(0, Math.floor(sk.shownScore))), 184, 209, 28, '#fff', 'right');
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
  text(c, String(F.info.level), 63, 258, 25, '#fff', 'center', ['#000', 4]);
  text(c, name, 63, 279, 14, '#fff', 'center', ['#000', 4]);
  drawMods(c, F.mods);
  // ネームプレート（1P は赤、角は斜め）
  const nb = 2 - 2 * E.w;
  oct(c, 10 + nb, 290 + nb, 190 - nb * 2, 54 - nb * 2, 9 - nb * 0.4);
  c.fillStyle = E.c;
  if (E.w > 0) c.fill();
  c.beginPath();
  c.moveTo(20, 292); c.lineTo(56, 292); c.lineTo(56, 342); c.lineTo(20, 342); c.lineTo(12, 334); c.lineTo(12, 300);
  c.closePath();
  c.fillStyle = vgrad(c, 292, 342, '#f0503c', '#a8221a');
  c.fill();
  text(c, '1P', 34, 318, 21, '#fff');
  c.save();
  c.beginPath();
  c.moveTo(58, 292); c.lineTo(190, 292); c.lineTo(198, 300); c.lineTo(198, 334); c.lineTo(190, 342); c.lineTo(58, 342);
  c.closePath();
  c.clip();
  c.fillStyle = '#239dbd';
  c.fillRect(58, 292, 140, 20);
  c.fillStyle = E.c;
  c.fillRect(58, 312, 140, 2 * E.w);
  c.fillStyle = '#eef5f7';
  c.fillRect(58, 314, 140, 28);
  c.restore();
  text(c, F.title, 128, 302, 11, '#fff', 'center', undefined, 132);
  text(c, F.name, 128, 328, 16, '#0c1518', 'center', undefined, 132);
  // 太鼓（叩いた面が光る）
  const drum = raster(c, 'drum.svg', 120, 133);
  if (drum) c.drawImage(drum, 207, 205, 120, 133);
  const last = new Map<string, (typeof F.fx.flashes)[number]>();
  for (const f of F.fx.flashes) {
    const k = f.kind + f.side;
    if ((last.get(k)?.t ?? -1e9) <= f.t) last.set(k, f);
  }
  const cx = 207 + 59.75, cy = 205 + 51.25;
  for (const f of last.values()) {
    const ms = F.wall - f.t;
    if (ms < 0 || ms >= 160) continue;
    const a = 1 - ms / 160;
    c.save();
    c.beginPath();
    if (f.side === 'L') c.rect(150, 190, cx - 150, 160);
    else c.rect(cx, 190, 150, 160);
    c.clip();
    c.globalAlpha = a;
    c.beginPath();
    if (f.kind === 'don') {
      c.ellipse(cx, cy, 46.75, 41.75, 0, 0, Math.PI * 2);
      c.fillStyle = 'rgba(242,71,42,0.75)';
      c.fill();
    } else {
      c.ellipse(cx, cy, 52, 47, 0, 0, Math.PI * 2);
      c.lineWidth = 7;
      c.strokeStyle = 'rgba(78,195,198,0.9)';
      c.stroke();
    }
    c.restore();
  }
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
    text(c, 'コンボ', 267, 286, 15, '#fff', 'center', ['#0b1417', 4]);
  }
}

function drawHits(c: CanvasRenderingContext2D, F: TndeFrame, jx: number) {
  for (const b of F.fx.bursts) {
    if (b.judge === 'bad') continue;
    const ms = F.wall - b.t;
    if (ms < 0 || ms >= 180) continue;
    const p = ms / 180;
    c.save();
    c.globalAlpha = 1 - p;
    c.beginPath();
    c.arc(jx, NOTE_Y, (b.big ? 56 : 40) + p * (b.big ? 34 : 24), 0, Math.PI * 2);
    c.lineWidth = (b.big ? 8 : 6) * (1 - p) + 1;
    c.strokeStyle = b.judge === 'good' ? '#ffe680' : '#ffffff';
    c.shadowColor = b.judge === 'good' ? '#ffb400' : '#8fe7ff';
    c.shadowBlur = 16;
    c.stroke();
    c.restore();
  }
}

function drawFlyers(sk: Skin, c: CanvasRenderingContext2D, F: TndeFrame, jxc: number) {
  for (const f of F.fx.flyers) {
    const theta = 36 + (F.wall - f.t) / 4;
    if (theta < 36 || theta > 140) continue;
    const p = sk.flyPos(theta, jxc);
    const t = f.note.type;
    const big = t === 'bigDon' || t === 'bigKa';
    circ(c, p.x / K, p.y / K, big, t === 'don' || t === 'bigDon' ? COL.don : COL.ka);
  }
}

/** 良・可・不可（金・白・灰の太い字に紺のふち。出るときに少し下へ動く） */
const JUDGE_COL: Record<string, [string, string, string]> = {
  good: ['#fff6b0', '#ffc21a', '#f08a00'],
  ok: ['#ffffff', '#f2f9fb', '#cfe9f2'],
  bad: ['#c9d4d8', '#9aabb2', '#6f8189'],
};
function drawJudge(c: CanvasRenderingContext2D, F: TndeFrame, jx: number) {
  const j = F.fx.judgeFx;
  if (!j) return;
  const ms = F.wall - j.t;
  if (ms < 0 || ms >= 300) return;
  const t = j.judge === 'good' ? '良' : j.judge === 'ok' ? '可' : '不可';
  const size = 52;
  const y = 150 + 19 * Math.min(1, ms / 83);
  const [a, b, d] = JUDGE_COL[j.judge] ?? JUDGE_COL.bad;
  const g = c.createLinearGradient(0, y - size * 0.45, 0, y + size * 0.45);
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
  c.strokeText(t, jx, y);
  c.strokeStyle = g;
  c.lineWidth = size * 0.045;
  c.strokeText(t, jx, y);
  c.fillStyle = g;
  c.fillText(t, jx, y);
  c.restore();
}
