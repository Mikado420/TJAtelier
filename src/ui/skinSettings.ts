import { dropAtelierCaches, preloadAtelier, type AtelierSkin } from '../render/atelier';
import { applyAtelierBg } from './atelierBg';

/** スキンの切り替え（src/ui/skinSettings.ts）が使う、main.ts 側のもの（main.ts を import すると循環するので、初期化のときに渡す） */
export type SkinDeps = {
  settings: { skin: 'std'; atDark: boolean };
  saveSettings: () => void;
  /** エディタの譜面を描き直す */
  invalidateView: () => void;
  /** プレイ画面の設定を反映し直す */
  applyPlaySettings: () => void;
  /** プレイ画面のスキン（用意ができてから返す） */
  anySkin: () => Promise<AtelierSkin>;
  /** エディタの見本の描画に使うスキン（null で外す） */
  setPreviewSkin: (sk: AtelierSkin | null) => void;
};

let deps: SkinDeps;

/** main.ts 側のものを受け取る（applyEdSkin などより前に呼ぶ） */
export function initSkinSettings(d: SkinDeps) {
  deps = d;
}

// プレイ画面などの文字（マキナス 4 Flat。もじワク研究）。canvas に描くので、起動したらすぐ読み込む。
// ページからの相対の場所で読む（GitHub Pages のサブパスでも、ローカルでも同じ）
// アトリエでは、Makinas の字の形を太らせた版（かな・記号は字の大きさの 4.1%、漢字は 2.2%。tools/font/thicken_makinas.py）を同じ名前で使う
const makinas: Record<'thin' | 'thick', FontFace | null> = { thin: null, thick: null };
export function useMakinas(thick: boolean) {
  try {
    const k = thick ? 'thick' : 'thin';
    let ff = makinas[k];
    if (!ff) {
      ff = new FontFace('Makinas 4 Flat', `url(fonts/${thick ? 'Makinas-4-Flat-At' : 'Makinas-4-Flat'}.woff)`, { display: 'swap' });
      makinas[k] = ff;
      void ff.load().catch(() => {});
    }
    const other = makinas[thick ? 'thin' : 'thick'];
    if (other) document.fonts.delete(other);
    if (!document.fonts.has(ff)) document.fonts.add(ff);
  } catch { /* FontFace が使えない */ }
}

// ---------- 画面の色（アトリエのライト・ダーク） ----------
export function applyEdSkin() {
  document.body.classList.add('at');
  const dark = !!deps.settings.atDark;
  if (document.body.classList.contains('at-dark') !== dark) {
    document.body.classList.toggle('at-dark', dark);
    dropAtelierCaches();
  }
  useMakinas(true);
  applyAtelierBg(true);
  preloadAtelier();
  deps.invalidateView();
  // エディタの見本もアトリエのプレイ画面で描く
  deps.setPreviewSkin(null);
  void deps.anySkin().then((sk) => deps.setPreviewSkin(sk));
}

/** 画面の色（アトリエのライト・ダーク） */
const SKINS: [string, string][] = [['light', 'ライト'], ['dark', 'ダーク']];
/** プレイ画面の絵の欄 */
export function skinRow() {
  const cur = deps.settings.atDark ? 'dark' : 'light';
  return `
    <div class="st-row"><span>スキン</span><div class="st-seg">${SKINS.map(([v, l]) => `<button data-skin="${v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}
export function onSkinClick(b: HTMLButtonElement) {
  deps.settings.skin = 'std';
  deps.settings.atDark = b.dataset.skin === 'dark';
  deps.saveSettings();
  b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  deps.applyPlaySettings();
  applyEdSkin();
}
