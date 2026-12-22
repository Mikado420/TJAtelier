// アトリエの背景。
// - 止まった絵（--at-bg）: プレイ・幕・起動のロゴ・絵がまだできていないときに使う。はじめは skins/atelier/bg-light.webp・bg-dark.webp
// - 動く背景（.at-scene）: 曲えらび・リザルト・設定・対戦・合作の画面の後ろに置く。奥・中・手前の 3 枚の層（atelierScene.ts）を
//   それぞれ違う速さで左へ流して奥行きを出す。層の絵は画面の大きさに合わせて 1 度だけ描き、CSS の変数（--at-far など）にする
import { LAYERS, LAYER_SPEED, TILE_W, VIEW_H, drawLayer, drawStill, type Layer } from './atelierScene';

const W0 = 1280, H0 = 720;
let shown = '';
let sizeKey = '';
let timer = 0;
let gen = 0;
let listening = false;
const layerUrls: string[] = [];

/** 今のモード（ライト・ダーク）の背景の絵の名前 */
export function atelierBgName() {
  return document.body.classList.contains('at-dark') ? 'bg-dark.webp' : 'bg-light.webp';
}
function fileUrl() {
  return new URL(`skins/atelier/${atelierBgName()}`, document.baseURI).href;
}

function setBg(u: string) {
  if (document.documentElement.style.getPropertyValue('--at-bg') !== `url("${u}")`) document.documentElement.style.setProperty('--at-bg', `url("${u}")`);
}

function toUrl(cv: HTMLCanvasElement): Promise<string | null> {
  return new Promise((r) => cv.toBlob((b) => r(b ? URL.createObjectURL(b) : null), 'image/png'));
}

/** 16:9 の枠（#root）の高さ */
function frameH() {
  return document.getElementById('root')?.clientHeight || window.innerHeight;
}

/** 層の 1 枚の幅（px）を、枠の高さに合わせる */
function setTileWidth() {
  document.documentElement.style.setProperty('--at-tw', `${(frameH() * TILE_W) / VIEW_H}px`);
}

async function rasterize() {
  const my = ++gen;
  setTileWidth();
  const dark = document.body.classList.contains('at-dark');
  // 層は枠の高さで描く（細かすぎると重いので、画素の倍率は 2 まで）
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const H = Math.round(frameH() * dpr);
  // 止まった絵は画面いっぱいを覆う大きさ（background-size: cover と同じ）
  const k = Math.max(window.innerWidth / W0, window.innerHeight / H0);
  const SW = Math.round(W0 * k * Math.min(3, window.devicePixelRatio || 1)), SH = Math.round(H0 * k * Math.min(3, window.devicePixelRatio || 1));
  const key = `${atelierBgName()}|${H}|${SW}x${SH}`;
  if (!(H > 0 && SW > 0 && SH > 0) || key === sizeKey) return;
  try {
    await new Promise((r) => setTimeout(r, 0));
    if (my !== gen) return;
    // 止まった絵
    const still = document.createElement('canvas');
    still.width = SW;
    still.height = SH;
    drawStill(still.getContext('2d')!, dark, SH);
    const su = await toUrl(still);
    still.width = still.height = 0;
    if (!su || my !== gen) return;
    const old = shown;
    shown = su;
    setBg(su);
    if (old) setTimeout(() => URL.revokeObjectURL(old), 2000);
    // 動く層
    const urls: string[] = [];
    for (const layer of LAYERS) {
      await new Promise((r) => setTimeout(r, 0));
      if (my !== gen) return;
      const cv = document.createElement('canvas');
      cv.width = Math.round((TILE_W * H) / VIEW_H);
      cv.height = H;
      const g = cv.getContext('2d')!;
      g.scale(H / VIEW_H, H / VIEW_H);
      drawLayer(g, layer, dark);
      const u = await toUrl(cv);
      cv.width = cv.height = 0;
      if (!u || my !== gen) return;
      urls.push(u);
    }
    const prev = layerUrls.splice(0, layerUrls.length, ...urls);
    LAYERS.forEach((l, i) => document.documentElement.style.setProperty(`--at-${l}`, `url("${urls[i]}")`));
    setTimeout(() => prev.forEach((u) => URL.revokeObjectURL(u)), 2000);
    sizeKey = key;
  } catch {
    // 描けないときはファイルの絵のまま
  }
}

/** アトリエの背景を出す（はじめはファイルの絵、描けたら差し替える。画面の大きさが変わったら作り直す） */
export function applyAtelierBg(on: boolean) {
  // モードが変わったら、前の絵は使わずに作り直す
  if (!sizeKey.startsWith(`${atelierBgName()}|`)) {
    shown = '';
    sizeKey = '';
    for (const l of LAYERS) document.documentElement.style.removeProperty(`--at-${l}`);
  }
  setBg(shown || fileUrl());
  if (!on) return;
  if (!listening) {
    listening = true;
    window.addEventListener('resize', () => {
      setTileWidth();
      clearTimeout(timer);
      timer = window.setTimeout(() => { if (document.body.classList.contains('at')) void rasterize(); }, 300);
    });
    watchScenes();
  }
  void rasterize();
}

// ---------- 動く背景を置く画面 ----------
const HOSTS = '#home, #home .at-mode, #result, #sheet.settings, .ol, .clobby';

/** 層が 1 周する秒数 */
const period = (l: Layer) => TILE_W / LAYER_SPEED[l];

function mountScene(host: HTMLElement) {
  if (host.querySelector(':scope > .at-scene')) return;
  const s = document.createElement('div');
  s.className = 'at-scene';
  s.setAttribute('aria-hidden', 'true');
  // どの画面でも同じ時計で流れる（画面を移っても背景が最初に戻らない）
  const now = performance.now() / 1000;
  s.innerHTML = LAYERS.map((l) => `<i class="${l}" style="animation-duration:${period(l).toFixed(1)}s;animation-delay:${-(now % period(l)).toFixed(2)}s"></i>`).join('');
  host.prepend(s);
}

function watchScenes() {
  const scan = () => document.querySelectorAll<HTMLElement>(HOSTS).forEach(mountScene);
  scan();
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
}
