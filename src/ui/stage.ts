/**
 * 「いつもの」スキンの背景: 夜空のグラデーション・星・破片に、線だけの多面体を浮かべる。
 * 960×540 を基準に描く（k 倍して描く先の座標に合わせる）。プレイ画面は canvas に直接、
 * 選曲・難易度選択・リザルトは画像にして CSS の背景に使う
 */

export type StageKind = 'play' | 'sel' | 'dif' | 'res';

type Ctx = CanvasRenderingContext2D;
const LINE = '159,228,255';

/** 決まった並びの乱数（毎回同じ絵になるように） */
function rng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

type PolyKind = 'ico' | 'oct' | 'cube';
/** [種類, 中心 x, 中心 y, 大きさ, 傾き x, 傾き y, 濃さ] */
type Poly = [PolyKind, number, number, number, number, number, number];

const POLYS: Record<StageKind, Poly[]> = {
  play: [['ico', 640, 400, 190, 0.4, 0.6, 0.55], ['oct', 180, 430, 90, 0.3, 0.5, 0.4], ['cube', 880, 90, 60, 0.5, 0.7, 0.35], ['oct', 420, 60, 40, 0.8, 0.2, 0.3], ['ico', 90, 120, 50, 0.2, 0.9, 0.3], ['cube', 360, 480, 46, 0.9, 0.4, 0.3], ['oct', 900, 470, 70, 0.4, 1.1, 0.4]],
  sel: [['ico', 820, 420, 150, 0.4, 0.6, 0.45], ['oct', 330, 470, 70, 0.3, 0.5, 0.35], ['cube', 900, 80, 46, 0.5, 0.7, 0.3], ['oct', 120, 120, 40, 0.8, 0.2, 0.3]],
  dif: [['ico', 200, 440, 160, 0.7, 0.3, 0.45], ['cube', 860, 470, 60, 0.5, 0.9, 0.35], ['oct', 560, 70, 44, 0.3, 0.6, 0.3]],
  res: [['oct', 820, 400, 140, 0.4, 0.8, 0.45], ['ico', 120, 470, 80, 0.5, 0.2, 0.35], ['cube', 520, 60, 40, 0.9, 0.4, 0.3]],
};

const T = (1 + Math.sqrt(5)) / 2;
const VERTS: Record<PolyKind, number[][]> = {
  oct: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
  cube: [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((v) => v.map((n) => n * 0.7)),
  ico: [[-1, T, 0], [1, T, 0], [-1, -T, 0], [1, -T, 0], [0, -1, T], [0, 1, T], [0, -1, -T], [0, 1, -T], [T, 0, -1], [T, 0, 1], [-T, 0, -1], [-T, 0, 1]].map((v) => v.map((n) => n / 1.9)),
};
const EDGE_MAX: Record<PolyKind, number> = { oct: 1.5, cube: 1.5, ico: 1.1 };

function drawPoly(c: Ctx, [kind, cx, cy, sc, ax, ay, op]: Poly) {
  const V = VERTS[kind];
  const cY = Math.cos(ay), sY = Math.sin(ay), cX = Math.cos(ax), sX = Math.sin(ax);
  const p = V.map(([x0, y0, z0]) => {
    const x = x0 * cY + z0 * sY;
    const z1 = -x0 * sY + z0 * cY;
    const y = y0 * cX - z1 * sX;
    const z = y0 * sX + z1 * cX;
    return [cx + x * sc, cy + y * sc, z];
  });
  // 頂点を結んだ外形をうっすら塗る
  c.fillStyle = 'rgba(111,211,255,0.03)';
  c.beginPath();
  p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.fill();
  c.lineWidth = 1;
  for (let i = 0; i < V.length; i++) {
    for (let j = i + 1; j < V.length; j++) {
      if (Math.hypot(V[i][0] - V[j][0], V[i][1] - V[j][1], V[i][2] - V[j][2]) >= EDGE_MAX[kind]) continue;
      // 奥の辺は薄く
      c.strokeStyle = `rgba(${LINE},${op * (p[i][2] + p[j][2] > 0 ? 1 : 0.4)})`;
      c.beginPath();
      c.moveTo(p[i][0], p[i][1]);
      c.lineTo(p[j][0], p[j][1]);
      c.stroke();
    }
  }
  c.fillStyle = `rgba(223,246,255,${op})`;
  for (const [x, y] of p) {
    c.beginPath();
    c.arc(x, y, 1.6, 0, Math.PI * 2);
    c.fill();
  }
}

function dots(c: Ctx, n: number, seed: number, rMin: number, rRange: number, aMin: number, aRange: number, color: string) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = R() * 960, y = R() * 540, r = rMin + R() * rRange;
    c.globalAlpha = aMin + R() * aRange;
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  c.globalAlpha = 1;
}

/** 浮かぶ破片（ゆがんだ四角） */
function shards(c: Ctx, n: number, seed: number, color: string, min: number, size: number, edge: boolean) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = R() * 960, y = R() * 540, w = min + R() * size, h = min + R() * size * 1.3;
    const rot = R() * Math.PI;
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.globalAlpha = 0.45 + R() * 0.55;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(w, h * 0.2);
    c.lineTo(w * 0.8, h);
    c.lineTo(-w * 0.1, h * 0.8);
    c.closePath();
    c.fillStyle = color;
    c.fill();
    if (edge) {
      c.lineWidth = 0.6;
      c.strokeStyle = 'rgba(127,214,255,0.25)';
      c.stroke();
    }
    c.restore();
  }
}

/** 楕円の放射グラデーション。cover = 外側も最後の色で塗る */
function glow(c: Ctx, cx: number, cy: number, rx: number, ry: number, stops: [number, string][], cover = false) {
  c.save();
  c.translate(cx, cy);
  c.scale(1, ry / rx);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, rx);
  for (const [o, col] of stops) g.addColorStop(o, col);
  c.fillStyle = g;
  const R = cover ? 1e5 : rx;
  c.fillRect(-R, -R, R * 2, R * 2);
  c.restore();
}

/**
 * 背景を描く。c は 960×540 の座標で描けるようにしておく（呼ぶ側で拡大する）。
 * x0〜x1 は横に広い画面で左右にはみ出して塗る範囲（960×540 の座標）
 */
export function paintStage(c: Ctx, kind: StageKind, x0 = 0, x1 = 960, y0 = 0, y1 = 540) {
  const W = x1 - x0, H = y1 - y0;
  if (kind === 'play') {
    const g = c.createLinearGradient(0, 0, 0, 540);
    g.addColorStop(0, '#071a34');
    g.addColorStop(0.5, '#0d2648');
    g.addColorStop(1, '#1b3d68');
    c.fillStyle = g;
    c.fillRect(x0, y0, W, H);
    // 奥の淡い光
    c.save();
    c.translate(600, 330);
    c.scale(1, 280 / 440);
    const h = c.createRadialGradient(0, 0, 0, 0, 0, 440);
    h.addColorStop(0, 'rgba(111,211,255,0.35)');
    h.addColorStop(1, 'rgba(111,211,255,0)');
    c.fillStyle = h;
    c.fillRect(-440, -440, 880, 880);
    c.restore();
  } else {
    c.fillStyle = '#040a18';
    c.fillRect(x0, y0, W, H);
    glow(c, 576, 0, 815, 760, [[0, '#2a5a8c'], [0.4, '#0c2346'], [0.8, '#040a18']]);
  }
  for (const p of POLYS[kind]) drawPoly(c, p);
  const s = { play: 5, sel: 1, dif: 2, res: 4 }[kind];
  if (kind === 'play') {
    // 塵: 星・細かい粒・小さな破片
    dots(c, 70, s, 0.3, 1.2, 0.15, 0.7, '#dff3ff');
    dots(c, 90, s + 900, 0.4, 0.9, 0.15, 0.5, '#cfefff');
    shards(c, 34, s + 5, '#040912', 3, 9, true);
    // 四隅を暗く
    glow(c, 528, 297, 720, 405, [[0.45, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0.75)']], true);
  } else {
    dots(c, 160, 90 + s, 0.3, 1.4, 0.2, 0.8, '#e4f4ff');
    shards(c, 22, 95 + s, '#030a16', 6, 26, false);
    // 下からの淡い光
    glow(c, 480, 648, 600, 520, [[0, 'rgba(160,220,255,0.25)'], [1, 'rgba(160,220,255,0)']]);
  }
}

const urls = new Map<string, string>();
/** 選曲などの画面の背景の画像（data URL）。大きさは px（画面の大きさ × 端末の細かさ） */
export function stageImage(kind: StageKind, w: number, h: number): string {
  const key = `${kind}|${w}|${h}`;
  const hit = urls.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d');
  if (!c) return '';
  // 960×540 を画面いっぱいに覆う大きさに合わせ、はみ出した所も塗る
  const k = Math.max(w / 960, h / 540);
  const ox = (w - 960 * k) / 2, oy = (h - 540 * k) / 2;
  c.setTransform(k, 0, 0, k, ox, oy);
  paintStage(c, kind, -ox / k, (w - ox) / k, -oy / k, (h - oy) / k);
  const url = cv.toDataURL('image/jpeg', 0.9);
  cv.width = 0;
  cv.height = 0;
  if (urls.size >= 4) urls.clear();
  urls.set(key, url);
  return url;
}
