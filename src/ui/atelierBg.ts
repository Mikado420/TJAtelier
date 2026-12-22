// アトリエの背景（skins/atelier/bg-light.webp・bg-dark.webp）。
// - 止まった絵（--at-bg）: 画面を覆う大きさの絵に 1 度だけして使う（ライト・ダークで絵を切り替える）
// - 動く背景（.at-scene）: 曲えらび・リザルト・設定・対戦・合作・幕・起動のロゴの画面の後ろに置き、ゆっくり左へ流す。
//   プレイ画面（キャンバス）も bgPhase() で同じ位置に流す。
//   絵とその左右反転を並べた 1 枚（--at-tile）を横に繰り返すので、つなぎ目が出ない

const W0 = 1280, H0 = 720;
let shown = '';
let sizeKey = '';
let timer = 0;
let gen = 0;
let listening = false;
let tile = '';

/** 16:9 の枠（#root）の高さ */
function frameH() {
  return document.getElementById('root')?.clientHeight || window.innerHeight;
}

/** 流す絵 1 枚（絵＋左右反転）の幅（px）を、枠の高さに合わせる */
function setTileWidth() {
  document.documentElement.style.setProperty('--at-tw', `${(frameH() * W0 * 2) / H0}px`);
}

/** 今のモード（ライト・ダーク）の背景の絵の名前 */
export function atelierBgName() {
  return document.body.classList.contains('at-dark') ? 'bg-dark.webp' : 'bg-light.webp';
}
function svgUrl() {
  return new URL(`skins/atelier/${atelierBgName()}`, document.baseURI).href;
}

function setBg(u: string) {
  if (document.documentElement.style.getPropertyValue('--at-bg') !== `url("${u}")`) document.documentElement.style.setProperty('--at-bg', `url("${u}")`);
}

async function rasterize() {
  const my = ++gen;
  setTileWidth();
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  // background-size: cover と同じ大きさ（画面いっぱいを覆う）
  const k = Math.max(window.innerWidth / W0, window.innerHeight / H0);
  const W = Math.round(W0 * k * dpr), H = Math.round(H0 * k * dpr);
  const key = `${atelierBgName()}|${W}x${H}|${frameH()}`;
  if (!(W > 0 && H > 0) || key === sizeKey) return;
  try {
    const im = new Image();
    im.src = svgUrl();
    await im.decode();
    if (my !== gen) return;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const g = cv.getContext('2d');
    if (!g) return;
    g.drawImage(im, 0, 0, W, H);
    const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/png'));
    cv.width = cv.height = 0;
    if (!blob || my !== gen) return;
    const u = URL.createObjectURL(blob);
    const old = shown;
    shown = u;
    setBg(u);
    if (old) setTimeout(() => URL.revokeObjectURL(old), 2000);
    // 流す絵: 枠の高さに合わせた絵と、その左右反転を横に並べる
    await new Promise((r) => setTimeout(r, 0));
    if (my !== gen) return;
    const th = Math.round(frameH() * Math.min(2, window.devicePixelRatio || 1));
    const tw = Math.round((th * W0) / H0);
    const tc = document.createElement('canvas');
    tc.width = tw * 2;
    tc.height = th;
    const tg = tc.getContext('2d');
    if (!tg) return;
    tg.drawImage(im, 0, 0, tw, th);
    tg.setTransform(-1, 0, 0, 1, tw * 2, 0);
    tg.drawImage(im, 0, 0, tw, th);
    const tb = await new Promise<Blob | null>((r) => tc.toBlob(r, 'image/png'));
    tc.width = tc.height = 0;
    if (!tb || my !== gen) return;
    const tu = URL.createObjectURL(tb);
    const oldTile = tile;
    tile = tu;
    document.documentElement.style.setProperty('--at-tile', `url("${tu}")`);
    if (oldTile) setTimeout(() => URL.revokeObjectURL(oldTile), 2000);
    sizeKey = key;
  } catch {
    // 絵にできないときは SVG のまま
  }
}

/** アトリエの背景を出す（はじめは SVG、絵ができたら差し替える。画面の大きさが変わったら作り直す） */
export function applyAtelierBg(on: boolean) {
  // モードが変わったら、前の絵は使わずに作り直す
  if (!sizeKey.startsWith(`${atelierBgName()}|`)) {
    shown = '';
    sizeKey = '';
    document.documentElement.style.removeProperty('--at-tile');
  }
  setBg(shown || svgUrl());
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
const HOSTS = '#home, #home .at-mode, #result, #sheet.settings, .ol, .clobby, .cu-dim, .spl-bg';
/** 1 周（絵 2 枚分）の秒数。1280×720 の単位で 1 秒に約 22 動く（画面 1 枚分に約 58 秒） */
export const PERIOD = 116;
/** 今、背景がどれだけ流れたか（0〜1 で 1 周。どの画面も同じ時計） */
export function bgPhase(now = performance.now()) {
  return ((now / 1000) % PERIOD) / PERIOD;
}
/** 動画用の画面の背景（::before）を同じ位置から流すための遅れ（秒） */
export function syncBgDelay(el: HTMLElement) {
  el.style.setProperty('--at-delay', `${-(performance.now() / 1000 % PERIOD).toFixed(2)}s`);
}

function mountScene(host: HTMLElement) {
  if (host.querySelector(':scope > .at-scene')) return;
  const s = document.createElement('div');
  s.className = 'at-scene';
  s.setAttribute('aria-hidden', 'true');
  // どの画面でも同じ時計で流れる（画面を移っても背景が最初に戻らない）
  const now = performance.now() / 1000;
  s.innerHTML = `<i style="animation-duration:${PERIOD}s;animation-delay:${-(now % PERIOD).toFixed(2)}s"></i>`;
  host.prepend(s);
}

function watchScenes() {
  const scan = () => document.querySelectorAll<HTMLElement>(HOSTS).forEach(mountScene);
  scan();
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
}
