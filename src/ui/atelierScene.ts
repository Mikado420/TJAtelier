// アトリエの背景（テック系）を、奥・中・手前の 3 枚の層に分けて描く。
// どの層も横につながる 1 枚（画面 2 枚ぶんの幅）で、層ごとに違う速さで左へ流して奥行きを出す。
// 座標は 1280×720（画面 1 枚）を単位にし、層の幅は TILE_W。

export const VIEW_H = 720;
export const TILE_W = 2560;
/** 層の名前（奥から） */
export const LAYERS = ['far', 'mid', 'near'] as const;
export type Layer = (typeof LAYERS)[number];
/** 層の流れる速さ（1280×720 の単位で 1 秒に動く量）。手前ほど速い */
export const LAYER_SPEED: Record<Layer, number> = { far: 4, mid: 9, near: 15 };

type Pal = {
  base: string; grid: string; blockA: string; blockB: string; hatch: string; line: string; faint: string;
  ink: string; speck: string; speck2: string; blue: string; stripe: string; panelInk: string;
};
const PAL: Record<'light' | 'dark', Pal> = {
  light: {
    base: '#e3e9ec', grid: 'rgba(110,135,148,0.13)', blockA: 'rgba(255,255,255,0.38)', blockB: 'rgba(160,178,188,0.17)',
    hatch: 'rgba(100,118,128,0.3)', line: 'rgba(80,98,108,0.5)', faint: 'rgba(80,98,108,0.25)', ink: 'rgba(38,48,54,0.85)',
    speck: 'rgba(60,165,205,0.28)', speck2: 'rgba(80,92,100,0.22)', blue: '#2fa8cf', stripe: 'rgba(47,168,207,0.62)', panelInk: '#ffffff',
  },
  dark: {
    base: '#0c1316', grid: 'rgba(150,185,198,0.06)', blockA: 'rgba(255,255,255,0.035)', blockB: 'rgba(0,0,0,0.28)',
    hatch: 'rgba(160,185,196,0.13)', line: 'rgba(170,192,202,0.36)', faint: 'rgba(170,192,202,0.18)', ink: 'rgba(215,230,236,0.8)',
    speck: 'rgba(69,195,230,0.3)', speck2: 'rgba(200,220,228,0.12)', blue: '#2fa8cf', stripe: 'rgba(47,168,207,0.55)', panelInk: '#ffffff',
  },
};

/** 決まった並びの乱数 */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 端をまたぐものも切れずにつながるよう、左右にずらして 3 回描く */
function wrap(_g: CanvasRenderingContext2D, x: number, w: number, draw: (x: number) => void) {
  draw(x);
  if (x + w > TILE_W) draw(x - TILE_W);
  if (x < 0) draw(x + TILE_W);
}

function hatchRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, step: number, color: string) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.strokeStyle = color;
  g.lineWidth = 1;
  g.beginPath();
  for (let d = -h; d < w + h; d += step) {
    g.moveTo(x + d, y + h);
    g.lineTo(x + d + h, y);
  }
  g.stroke();
  g.restore();
}

function node(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, pal: Pal) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = pal.base;
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 1.2;
  g.stroke();
}

// ---------- 奥: 地の色・方眼・薄い四角・斜線の四角・長い線・点 ----------
function drawFar(g: CanvasRenderingContext2D, pal: Pal) {
  const R = rng(11);
  g.fillStyle = pal.base;
  g.fillRect(0, 0, TILE_W, VIEW_H);
  // 方眼
  g.strokeStyle = pal.grid;
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x < TILE_W; x += 20) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, VIEW_H); }
  for (let y = 0; y < VIEW_H; y += 20) { g.moveTo(0, y + 0.5); g.lineTo(TILE_W, y + 0.5); }
  g.stroke();
  // 薄い四角（重ねる）
  for (let i = 0; i < 46; i++) {
    const w = 80 + R() * 240, h = 50 + R() * 200;
    const x = Math.round(R() * TILE_W / 20) * 20, y = Math.round((R() * (VIEW_H + 80) - 60) / 20) * 20;
    const c = R() < 0.55 ? pal.blockA : pal.blockB;
    wrap(g, x, w, (xx) => { g.fillStyle = c; g.fillRect(xx, y, w, h); });
  }
  // 斜線の四角
  for (let i = 0; i < 9; i++) {
    const w = 120 + R() * 200, h = 90 + R() * 160;
    const x = R() * TILE_W, y = R() * (VIEW_H - h);
    wrap(g, x, w, (xx) => hatchRect(g, xx, y, w, h, 9, pal.hatch));
  }
  // 字の行に見える短い線のかたまり
  for (let i = 0; i < 10; i++) {
    const x = R() * TILE_W, y = 30 + R() * (VIEW_H - 80);
    const rows = 3 + Math.floor(R() * 3);
    wrap(g, x, 110, (xx) => {
      g.strokeStyle = pal.faint;
      g.lineWidth = 2;
      g.beginPath();
      for (let r = 0; r < rows; r++) {
        let cx = xx;
        while (cx < xx + 70 + R() * 30) {
          const len = 8 + R() * 22;
          g.moveTo(cx, y + r * 7); g.lineTo(cx + len, y + r * 7);
          cx += len + 4;
        }
      }
      g.stroke();
    });
  }
  // 長い横線と縦線（端に丸）
  g.lineWidth = 1;
  for (let i = 0; i < 12; i++) {
    const y = Math.round(20 + R() * (VIEW_H - 40)) + 0.5;
    const x = R() * TILE_W, w = 260 + R() * 620;
    wrap(g, x, w, (xx) => {
      g.strokeStyle = pal.faint;
      g.beginPath(); g.moveTo(xx, y); g.lineTo(xx + w, y); g.stroke();
      if (R() < 0.6) node(g, xx + w, y, 3.5, pal.line, pal);
    });
  }
  for (let i = 0; i < 8; i++) {
    const x = Math.round(R() * TILE_W) + 0.5, y = R() * VIEW_H * 0.6, h = 120 + R() * 320;
    wrap(g, x, 2, (xx) => { g.strokeStyle = pal.faint; g.beginPath(); g.moveTo(xx, y); g.lineTo(xx, y + h); g.stroke(); });
  }
  // 点（しみ）
  for (let i = 0; i < 260; i++) {
    const x = R() * TILE_W, y = R() * VIEW_H, r = 0.8 + R() * R() * 4.5;
    wrap(g, x, r * 2, (xx) => { g.fillStyle = R() < 0.6 ? pal.speck : pal.speck2; g.beginPath(); g.arc(xx, y, r, 0, Math.PI * 2); g.fill(); });
  }
}

// ---------- 中: 回路の線・記号（⊠・矢印・照準・角・×・＋・○○○●・目盛り・ひし形の線） ----------
function drawMid(g: CanvasRenderingContext2D, pal: Pal) {
  const R = rng(23);
  g.lineCap = 'square';
  // 回路の線（折れ線、端に丸）
  for (let i = 0; i < 10; i++) {
    const x = R() * TILE_W, y = 40 + R() * (VIEW_H - 80);
    const a = 60 + R() * 140, b = 40 + R() * 110, up = R() < 0.5 ? -1 : 1;
    wrap(g, x, a + b + 20, (xx) => {
      g.strokeStyle = pal.line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(xx, y);
      g.lineTo(xx + a, y);
      g.lineTo(xx + a + b * 0.7, y + up * b * 0.7);
      g.lineTo(xx + a + b * 0.7, y + up * b * 0.7 + up * 40);
      g.stroke();
      node(g, xx, y, 3.5, pal.line, pal);
      node(g, xx + a + b * 0.7, y + up * b * 0.7 + up * 40, 3.5, pal.line, pal);
    });
  }
  // ひし形の線の重なり
  for (let i = 0; i < 2; i++) {
    const cx = 380 + i * 1280 + R() * 520, cy = 200 + R() * 320, s = 170 + R() * 60;
    wrap(g, cx - s - 60, (s + 60) * 2, (dx) => {
      const x0 = dx + s + 60;
      g.strokeStyle = pal.faint;
      g.lineWidth = 1;
      for (let k = 0; k < 4; k++) {
        const o = k * 22;
        g.beginPath();
        g.moveTo(x0 - s + o, cy); g.lineTo(x0 + o, cy - s); g.lineTo(x0 + s + o, cy); g.lineTo(x0 + o, cy + s); g.closePath();
        g.stroke();
      }
    });
  }
  const sym = (kind: number, x: number, y: number) => {
    g.strokeStyle = pal.ink;
    g.fillStyle = pal.ink;
    g.lineWidth = 1.6;
    g.beginPath();
    switch (kind) {
      case 0: g.rect(x, y, 34, 34); g.moveTo(x, y); g.lineTo(x + 34, y + 34); break; // ⊠
      case 1: g.moveTo(x, y + 28); g.lineTo(x + 28, y); g.moveTo(x + 12, y); g.lineTo(x + 28, y); g.lineTo(x + 28, y + 16); break; // ↗
      case 2: g.arc(x + 14, y + 14, 12, 0, Math.PI * 2); g.moveTo(x - 4, y + 14); g.lineTo(x + 32, y + 14); g.moveTo(x + 14, y - 4); g.lineTo(x + 14, y + 32); break; // 照準
      case 3: g.moveTo(x, y + 12); g.lineTo(x, y); g.lineTo(x + 12, y); break; // 角
      case 4: g.moveTo(x, y); g.lineTo(x + 11, y + 11); g.moveTo(x + 11, y); g.lineTo(x, y + 11); break; // ×
      case 5: g.moveTo(x + 6, y); g.lineTo(x + 6, y + 12); g.moveTo(x, y + 6); g.lineTo(x + 12, y + 6); break; // ＋
      case 6: { // ○○○●
        for (let k = 0; k < 4; k++) { g.moveTo(x + k * 13 + 4.5, y); g.arc(x + k * 13, y, 4.5, 0, Math.PI * 2); }
        g.stroke();
        g.beginPath();
        g.arc(x + 39, y, 4.5, 0, Math.PI * 2);
        g.fill();
        return;
      }
      case 7: { // 目盛り
        g.moveTo(x, y); g.lineTo(x + 130, y);
        for (let k = 0; k <= 26; k++) { const h = k % 5 === 0 ? 9 : 5; g.moveTo(x + k * 5, y); g.lineTo(x + k * 5, y - h); }
        g.lineWidth = 1;
        break;
      }
    }
    g.stroke();
  };
  // 記号をばらして置く（同じ種類が固まらないよう、列ごとに置く）
  const kinds = [0, 0, 1, 1, 1, 2, 2, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 7];
  const cols = 34;
  for (let i = 0; i < cols; i++) {
    const x = (i + R() * 0.8) * (TILE_W / cols);
    const n = 1 + Math.floor(R() * 2);
    for (let k = 0; k < n; k++) {
      const kind = kinds[Math.floor(R() * kinds.length)];
      const y = 30 + R() * (VIEW_H - 70);
      wrap(g, x, 140, (xx) => sym(kind, xx, y));
    }
  }
}

// ---------- 手前: 水色（角切りの板・斜めの帯・帯・×の付いた枠） ----------
function drawNear(g: CanvasRenderingContext2D, pal: Pal) {
  const R = rng(37);
  const panel = (x: number, y: number, w: number, h: number) => {
    const k = Math.min(w, h) * 0.17;
    g.fillStyle = pal.blue;
    g.beginPath();
    g.moveTo(x, y); g.lineTo(x + w - k, y); g.lineTo(x + w, y + k); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.closePath();
    g.fill();
    g.strokeStyle = pal.panelInk;
    g.fillStyle = pal.panelInk;
    g.lineWidth = 1.5;
    // 回路の線と行
    const ax = x + w * 0.07, ay = y + h * 0.12, bx = x + w * 0.42, ex = x + w * 0.62;
    g.beginPath();
    g.moveTo(ax, ay); g.lineTo(bx, ay); g.lineTo(ex, ay + (ex - bx)); g.lineTo(ex, y + h * 0.88);
    for (let r = 0; r < 3; r++) { const yy = y + h * (0.6 + r * 0.12); g.moveTo(ex, yy); g.lineTo(ex + 8, yy); g.moveTo(ex + 14, yy); g.lineTo(x + w * 0.86, yy); }
    g.stroke();
    g.beginPath(); g.arc(ax, ay, 3, 0, Math.PI * 2); g.fill();
    const cx = x + w * 0.09, cy = y + h * 0.85;
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(cx - 5, cy - 5); g.lineTo(cx + 5, cy + 5); g.moveTo(cx + 5, cy - 5); g.lineTo(cx - 5, cy + 5); g.stroke();
  };
  const stripes = (x: number, y: number, h: number) => {
    g.fillStyle = pal.stripe;
    for (let k = 0; k < 4; k++) {
      const x0 = x + k * 34;
      g.beginPath();
      g.moveTo(x0, y + h); g.lineTo(x0 + 16, y + h); g.lineTo(x0 + 16 + h * 0.66, y); g.lineTo(x0 + h * 0.66, y); g.closePath();
      g.fill();
    }
  };
  const bar = (x: number, y: number, w: number, outline: boolean) => {
    if (!outline) { g.fillStyle = pal.blue; g.fillRect(x, y, w, 12); return; }
    g.strokeStyle = pal.blue;
    g.lineWidth = 1.5;
    g.strokeRect(x + 0.75, y + 0.75, w, 18);
    const cx = x + w - 12, cy = y + 10;
    g.beginPath(); g.moveTo(cx - 5, cy - 5); g.lineTo(cx + 5, cy + 5); g.moveTo(cx + 5, cy - 5); g.lineTo(cx - 5, cy + 5); g.stroke();
  };
  // 画面 1 枚に、板 1〜2・帯 1・横帯 1〜2 くらい。上と下に交互に置いて固まらないようにする
  const slots = 8;
  for (let i = 0; i < slots; i++) {
    const x0 = i * (TILE_W / slots) + R() * 60;
    const top = i % 2 === 0;
    const kind = i % 4;
    if (kind === 0 || kind === 3) {
      const w = 150 + R() * 60, h = w * 0.66;
      const y = top ? 70 + R() * 120 : 400 + R() * 150;
      wrap(g, x0, w, (xx) => panel(xx, y, w, h));
      if (R() < 0.7) wrap(g, x0, w, (xx) => bar(xx, y + h + 14, w, true));
    } else {
      const h = 110 + R() * 50;
      const y = top ? 120 + R() * 110 : 380 + R() * 160;
      wrap(g, x0, 260, (xx) => stripes(xx, y, h));
      if (R() < 0.6) {
        const by = top ? y + h + 120 + R() * 60 : y - 90 - R() * 40;
        wrap(g, x0 + 60, 160, (xx) => bar(xx, by, 120 + R() * 60, false));
      }
    }
  }
}

/** 層を 1 枚描く（g は TILE_W × VIEW_H の単位に縮めてある前提） */
export function drawLayer(g: CanvasRenderingContext2D, layer: Layer, dark: boolean) {
  const pal = PAL[dark ? 'dark' : 'light'];
  if (layer === 'far') drawFar(g, pal);
  else if (layer === 'mid') drawMid(g, pal);
  else drawNear(g, pal);
}

/** 層をつなげた絵（offset 単位だけ左へ流したところ）を、画面 1 枚の大きさで描く。止まった背景（プレイ・幕など）に使う */
export function drawStill(g: CanvasRenderingContext2D, dark: boolean, H: number, t = 0) {
  const k = H / VIEW_H;
  for (const layer of LAYERS) {
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(TILE_W * k);
    cv.height = H;
    const lg = cv.getContext('2d')!;
    lg.scale(k, k);
    drawLayer(lg, layer, dark);
    const off = ((LAYER_SPEED[layer] * t) % TILE_W) * k;
    g.drawImage(cv, -off, 0);
    g.drawImage(cv, cv.width - off, 0);
  }
}
