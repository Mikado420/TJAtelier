// アトリエの背景（skins/atelier/bg.svg）を CSS の背景（--at-bg）にする。
// SVG のままだと、描き直しのたびに 1,600 個の丸とぼかしを描くので重い。画面を覆う大きさの絵に 1 度だけして使う

const W0 = 1280, H0 = 720;
let shown = '';
let sizeKey = '';
let timer = 0;
let gen = 0;
let listening = false;

function svgUrl() {
  return new URL('skins/atelier/bg.svg', document.baseURI).href;
}

function setBg(u: string) {
  if (document.documentElement.style.getPropertyValue('--at-bg') !== `url("${u}")`) document.documentElement.style.setProperty('--at-bg', `url("${u}")`);
}

async function rasterize() {
  const my = ++gen;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  // background-size: cover と同じ大きさ（画面いっぱいを覆う）
  const k = Math.max(window.innerWidth / W0, window.innerHeight / H0);
  const W = Math.round(W0 * k * dpr), H = Math.round(H0 * k * dpr);
  const key = `${W}x${H}`;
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
    sizeKey = key;
    setBg(u);
    if (old) setTimeout(() => URL.revokeObjectURL(old), 2000);
  } catch {
    // 絵にできないときは SVG のまま
  }
}

/** アトリエの背景を出す（はじめは SVG、絵ができたら差し替える。画面の大きさが変わったら作り直す） */
export function applyAtelierBg(on: boolean) {
  setBg(shown || svgUrl());
  if (!on) return;
  if (!listening) {
    listening = true;
    window.addEventListener('resize', () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => { if (document.body.classList.contains('at')) void rasterize(); }, 300);
    });
  }
  void rasterize();
}
