// アトリエのネームプレート（TNDE と同じ並び: 左に 1P、上に称号の帯、下に名前、段位は 1P の右で帯と下の端にくっつける）。
// HTML（曲えらび・リザルト）は plateHtml、プレイ画面のキャンバスは render/atelier.ts の drawPlate が同じ形で描く
import type { PlateStyle } from '../render/tnde';

/** 称号・段位の見た目（render/tnde.ts の DEFAULT_PROFILE と同じ。循環 import を避けるためここにも置く） */
const DEF: PlateStyle = { titleStyle: 'purple', titleColor: '#2e9bff', danOn: false, dan: '初段', danFrame: 'gold', danPass: 'red' };
/** 足りない所を埋めた見た目 */
export function plateStyle(p?: Partial<PlateStyle>): PlateStyle {
  return { ...DEF, ...(p ?? {}) };
}

/** #rrggbb を to へ t だけ寄せる */
function mix(hex: string, to: number, t: number) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.round(((n >> s) & 255) * (1 - t) + to * t);
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

/** 称号の帯の色（明るい色・暗い色） */
export function plateTitleColors(p: PlateStyle): [string, string] {
  if ((p.titleStyle === 'goldc' || p.titleStyle === 'purplec') && /^#[0-9a-f]{6}$/i.test(p.titleColor)) return [mix(p.titleColor, 255, 0.3), mix(p.titleColor, 0, 0.35)];
  if (p.titleStyle === 'wood') return ['#d9a066', '#8a5428'];
  if (p.titleStyle === 'gold' || p.titleStyle === 'goldc') return ['#ffe07a', '#c98a12'];
  return ['#b157ff', '#6b1fd6'];
}

/** 段位（出さないときは空） */
export function plateDan(p: PlateStyle) {
  return p.danOn && p.dan.trim() ? [...p.dan.trim()].slice(0, 3).join('') : '';
}

/** 段位の縁の色 */
export const DAN_FRAME: Record<PlateStyle['danFrame'], string[]> = {
  silver: ['#b8c4ca'],
  gold: ['#e8b830'],
  rainbow: ['#ff5a5a', '#ffd84a', '#5ae07a', '#4ab8ff', '#b46bff'],
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** ネームプレートの HTML（大きさは置く所の --np = 330 分の 1 の幅） */
export function plateHtml(name: string, title: string, profile?: Partial<PlateStyle>) {
  const p = plateStyle(profile);
  const [t1, t2] = plateTitleColors(p);
  const dan = plateDan(p);
  const fr = DAN_FRAME[p.danFrame] ?? DAN_FRAME.gold;
  const frame = fr.length > 1 ? `linear-gradient(90deg, ${fr.join(', ')})` : fr[0];
  return `<span class="atnp${dan ? ' dan' : ''}" style="--t1:${t1};--t2:${t2}"><i class="atnp-base"></i><i class="atnp-band"></i><small>${esc(title)}</small>${
    dan ? `<em style="--fr:${frame}"><span class="${p.danPass === 'gold' ? 'gold' : ''}">${esc(dan)}</span></em>` : ''
  }<b>${esc(name)}</b><u>1P</u></span>`;
}
