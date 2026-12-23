import { paintMesh } from '../ui/mesh';
import { beatAt, jposAt, lyricAt, scrollAheadV, scrollBaseV, type Course, type Note } from '../chart/types';
import { jposRange, plainScroll, VisibleIndex } from './visible';
import { clearLine, type Game, type HitKind, type Judge, type JudgeEvent, type NoteState } from '../engine/game';
import { starSlots, STAR_RED } from '../chart/stars';
import { drawEndFx, END_HOLD, type EndKind } from './endfx';
import { pixelRatio } from '../orient';
import type { AtelierSkin } from './atelier';
import { TW, TH, type PlayFx, type PlayInfo, type PlateStyle, type PlayMods } from './frame';
import { BIG_SCALE, clearTextCache, drawCachedText, drawAny, drawBalloon, drawNoteHead, isBig, outlinedText } from './notes';

/**
 * テストプレイ画面。太鼓の達人のプレイ画面（2000×1125 のスクリーンショット）から
 * 位置・大きさを測った「基準座標」で描き、画面サイズに合わせて拡大縮小する。
 * 公式の画像・キャラクターは使わず、配置と演出の動きだけを再現している。
 */

// ---------- 基準座標（2000×1125） ----------
const REF_W = 2000;
const REF_H = 1125;
const LANE_X = 515; // レーン左端（左パネルの右端）
// 参考動画（1920×1080）で測った位置を 2000×1125 に直した値
const LANE_TOP = 299;
const LANE_BOTTOM = 506;
const TEXT_BOTTOM = 550; // 音符文字の帯の下端
/** エディタのプレビューに出す帯（左のパネルの上の端〜音符文字の帯の下） */
const PV_TOP = 284;
const PV_BOTTOM = 555;
/** エディタの見本の下の端（エディタの、見本とレーンの間のすき間と同じ色） */
const PV_GAP = '#0c0e10';
const JX = 634; // 判定枠の中心
const JY = 402;
const NR = 54; // 通常ノーツの半径（黒縁を含む）
const MEASURE_PX = 1470; // ハイスピード 1.0 で 1 小節が流れる距離
/** 譜面分岐のレーンの色（普通・玄人・達人） */
/** 譜面分岐の塗り替え（上から下へ）にかける時間（ms） */
const BRANCH_WIPE = 200;
const BRANCH_TINT = ['', 'rgba(58,150,210,0.36)', 'rgba(200,70,190,0.36)'];
const BRANCH_NAME = ['NORMAL', 'EXPERT', 'MASTER'];

/** #JPOSSCROLL の距離（px）は、横 1280 の画面での px として、この画面の基準座標（横 2000）に直す */
const JPOS_SCALE = REF_W / 1280;
/**
 * 魂ゲージ（参考画面で測った位置）。台座は画面の右端まで続き、クリア欄で一段高くなる。
 * 通常の目盛りは x1〜split、クリアの目盛りは clearX〜x2 で、クリアの目盛りは上へ長い（clearTop から）
 */
const GAUGE = { x1: 771, split: 1621, clearX: 1623, x2: 1857, y1: 260, y2: 293, clearTop: 225, segs: 50 };
/** 台座: 左端・通常の上端・クリア欄の上端・下端、段差の斜めの上と下の x */
const GAUGE_BASE = { x0: 757, top: 247, tabTop: 212, bottom: 298, stepTop: 1611, stepBottom: 1577 };
/** 魂の字の枠（叩いたノーツはこの中心へ飛んでいく） */
const SOUL = { x0: 1875, x1: 1946, y0: 225, y1: 287 };
const FLOWER = { x: (SOUL.x0 + SOUL.x1) / 2, y: (SOUL.y0 + SOUL.y1) / 2 };
const DRUM = { x: 417, y: 418, r: 76 };
/** 動画用の画面: レーン（左のパネルも）をこれだけ下へずらす（上は曲の情報、下は帯） */
export const BC_DY = 380;
const BALLOON_X = 690; // ふくらむ風船の吹き口（参考動画では判定枠の少し右） // 左パネルのコンボ太鼓
const FONT = "'Atelier ACS', 'Makinas 4 Flat', 'Hiragino Sans', 'Noto Sans JP', system-ui, sans-serif";

const JUDGE_TEXT: Record<Judge, string> = { good: '良', ok: '可', bad: '不可' };
const COURSE_LABEL: Record<string, [string, string]> = {
  // 難易度の色（CSS の --c-easy など と同じ）: かんたん 朱色・ふつう 黄緑・むずかしい 青緑・おに 赤紫・裏おに 紫
  Easy: ['かんたん', '#e8603c'],
  Normal: ['ふつう', '#8cc63e'],
  Hard: ['むずかしい', '#1fa59a'],
  Oni: ['おに', '#c8337e'],
  Edit: ['おに', '#7b4bd0'],
};

interface Fx { t: number }
interface Burst extends Fx { judge: Judge; big: boolean }
/** ジャンルの色（タイトル横の丸とジャンル名の帯） */
const GENRE_COLOR: [RegExp, string][] = [
  [/ポップ|pop/i, '#3fc1c9'],
  [/アニメ|anime/i, '#f39a1e'],
  [/ボーカロイド|ボカロ|vocaloid/i, '#9aa4b1'],
  [/キッズ|どうよう|kids/i, '#f2799e'],
  [/バラエティ|variety/i, '#52b84a'],
  [/クラシック|classic/i, '#c9a227'],
  [/ゲーム|game/i, '#9a5ad6'],
  [/ナムコ|オリジナル|original/i, '#e5532d'],
];
interface Flyer extends Fx { note: Note }
interface Flash extends Fx { kind: HitKind; side: 'L' | 'R' }

export interface Layout {
  w: number;
  h: number;
  laneY: number;
  laneH: number;
  judgeX: number;
  /** 画面の横の中心（画面 px） */
  drumX: number;
  /** 太鼓の面（楕円）の横の半径（画面 px）。面の中がドン、それ以外（縁・画面の端まで）がカッ */
  drumHalf: number;
  /** 太鼓の面の中心の高さと、縦の半径（画面 px） */
  drumY: number;
  drumRY: number;
  /** これより上は指を置いておく場所（叩いても反応しない）。0 ならなし（画面 px） */
  restBottom: number;
  /** 背景の動画を「上だけ」に出すときの範囲（画面 px） */
  top: { x: number; y: number; w: number; h: number };
  /** レーンより下（床の所） */
  bottom: { x: number; y: number; w: number; h: number };
}

/** オンライン対戦の相手（小さいレーンで下に並べる） */
export interface Opponent {
  id: string;
  name: string;
  score: number;
  combo: number;
  gauge: number;
  /** 音符ごとの判定（0 まだ / 1 良 / 2 可 / 3 不可） */
  marks: Uint8Array;
  good: number;
  ok: number;
  bad: number;
  /** 最後に判定したとき */
  fx: { j: number; t: number; i: number } | null;
  /** アトリエの相手のレーンの演出（レーン・判定枠・火花・良可不可の字・太鼓）。t は画面の時刻 */
  pfx?: { bursts: PlayFx['bursts']; flashes: PlayFx['flashes']; judgeFx: PlayFx['judgeFx'] };
  status: '' | 'fin' | 'quit' | 'lost';
  /** 遊んでいる難易度（パネルに出す。Easy / Normal / Hard / Oni / Edit） */
  course?: string;
  /** パネルに出す説明（無ければ「オンライン対戦」） */
  tag?: string;
  /**
   * オンライン: 届いた判定（曲の時刻つき）。その時刻になったら印・光・数を当てる。
   * t が無い（前の版の相手）ときはすぐ当てる
   */
  queue?: { i: number; j: number; t?: number }[];
  /** オンライン: 相手が叩いたすべての入力（何もない所を叩いたものも）。t = 曲の時刻、k = 0 ドン左 / 1 ドン右 / 2 カッ左 / 3 カッ右 */
  taps?: { t: number; k: number }[];
  /** 相手のレーンを何秒遅らせて描くか（届くまでの遅れ。判定・叩いた所が音符とずれないように） */
  delay?: number;
  /** 届いたときの遅れの記録（秒） */
  lags?: number[];
  /** 判定枠を過ぎた音符を、判定が届くまで消しておく長さ（秒。届くまでの遅れに合わせる） */
  hold?: number;
  /** 自分と違う難易度で遊んでいるとき: その難易度の譜面（音符の位置はこれで求める） */
  lane?: { game: Game; course: Course; vis: number[]; bars: number[] };
}

/**
 * 左のパネルの背景: 上から下へ明るい色 → 深い色。上に柔らかい光の帯、細い横線、下の端に明るい線
 * （ネームプレート・太鼓などはこの上に描く）
 */
function paintPanelBg(ctx: CanvasRenderingContext2D, x: number, w: number, top: string, mid: string, bottom: string) {
  const y = LANE_TOP - 6;
  const h = TEXT_BOTTOM - LANE_TOP + 12;
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, top);
  g.addColorStop(0.45, mid);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  const band = ctx.createLinearGradient(0, y, 0, y + 95);
  band.addColorStop(0, 'rgba(255,255,255,0.16)');
  band.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = band;
  ctx.fillRect(x, y, w, 95);
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let ly = y; ly < y + h; ly += 6) ctx.fillRect(x, ly, w, 1.5);
  ctx.fillStyle = '#93cde2';
  ctx.fillRect(x, y + h - 5, w, 5);
}

/** ゲージが満タンのときの虹色（毎フレーム色の文字列を作らないよう前もって作っておく） */
const RAINBOW = Array.from({ length: 360 }, (_, h) => `hsl(${h},90%,58%)`);
/** RAINBOW と同じ色を数値で（360 色 × RGB） */
const RAINBOW_RGB = (() => {
  const out = new Uint8ClampedArray(360 * 3);
  const S = 0.9;
  const L = 0.58;
  const a = S * Math.min(L, 1 - L);
  for (let h = 0; h < 360; h++) {
    const f = (n: number) => {
      const k = (n + h / 30) % 12;
      return L - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    out[h * 3] = Math.round(f(0) * 255);
    out[h * 3 + 1] = Math.round(f(8) * 255);
    out[h * 3 + 2] = Math.round(f(4) * 255);
  }
  return out;
})();

const ease = (x: number) => 1 - (1 - x) * (1 - x);

/** 後ろに動画・画像があるときの、音符が流れる所の不透明度 */
const LANE_SEE_ALPHA = 0.75;

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  layout!: Layout;
  speed = 1;
  /** ひとりで遊ぶとき: パネルの上の良・可・不可・連打と、下の拍子を出す（設定） */
  hudOn = { counts: true, beat: true };
  /** 演奏オプションのドロン: 自分のレーンの音符を描かない（下の文字は出す） */
  doron = false;
  /** 演奏オプション（スキンは印を出す） */
  mods: PlayMods | null = null;
  /** タッチ用: 中央のドンの帯の幅（画面の幅に対する割合） */
  donWidth = 0.6;
  /** 画面上部（レーンより上）を「指置き」にする（iPhone の取りこぼし対策） */
  restZone = false;
  /** タッチ操作用の太鼓を画面下に描くか */
  touch = matchMedia('(pointer: coarse)').matches;
  /** タッチ用の太鼓を（半透明で）描くか。描かなくても叩ける */
  padVisible = true;
  /** オンライン対戦の相手（いなければ空） */
  opponents: Opponent[] = [];
  private hud: HTMLCanvasElement | null = null;
  /** HUD に描いてある相手のパネルの中身（変わったら描き直す） */
  private hudKeys = new Map<string, string>();

  /** オンライン対戦の相手を決める（背景・解像度を作り直す） */
  setOpponents(list: Opponent[]) {
    this.opponents = list;
    this.resize();
  }

  /** 自分のレーンで求めた、画面に入る音符 [番号, x, 終わりの x, …]（相手のレーンで使い回す） */
  private visNotes: number[] = [];
  private visBars: number[] = [];

  private dpr = 1;
  /** 今の絵の細かさ（端末の px に対する倍率） */
  get drawRatio() {
    return this.dpr;
  }
  private s = 1;
  private ox = 0;
  private oy = 0;
  private vis = { x0: 0, y0: 0, x1: REF_W, y1: REF_H };
  /** 画面下の太鼓（画面 px） */
  private pad = { x: 0, top: 0, half: 1, w: 1, h: 1 };

  private bursts: Burst[] = [];
  private flyers: Flyer[] = [];
  private flashes: Flash[] = [];
  private touches: { kind: HitKind; x: number; y: number; t: number }[] = [];
  private judgeFx: { judge: Judge; t: number } | null = null;
  private comboPop = 0;
  private lastCombo = 0;
  private banner: { combo: number; t: number } | null = null;
  private flowerPop = 0;
  /** ゴーゴータイムの始まりに下の背景で上がる花火 */
  /** 床から噴き上がる火花の柱（ゴーゴーの始まり）。t = 噴き出し始めた時刻 */
  private fireworks: { x: number; t: number; n: number }[] = [];
  private wasGogo = false;
  /** 風船が割れた瞬間（白い輪） */
  private rainbow: number | null = null;
  /** 大音符の光の粒（飛んでいく音符の後ろに残るきらきら） */
  private sparkles: { x: number; y: number; vx: number; vy: number; t: number }[] = [];
  /** 加算された点数の表示（スコアの上に出る） */
  private scoreFx: { add: number; t: number } | null = null;
  private lastScore = 0;
  private rollFx: { count: number; t: number; balloon: boolean; hits: number } | null = null;
  private labels = new WeakMap<Game, Map<Note, string>[]>();
  private topPattern: CanvasPattern | null = null;
  private topTile: HTMLCanvasElement | null = null;
  private bandTile: HTMLCanvasElement | null = null;
  /** 動かない背景（上の模様・下の背景・帯）を前もって描いておいたもの */
  private bg: HTMLCanvasElement | null = null;
  /** 背景の canvas が真っ黒（#000）だけか（スキンで、後ろに何も出さないとき。後ろの .play も黒なので隠してよい） */
  private bgBlack = false;
  /** 背景の canvas を画面に出しているか */
  private bgShown = true;
  /** 開発用の見比べで、背景の canvas を必ず出す */
  private forceLayer = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    // 動かない背景は、プレイ画面の canvas の後ろに置いた別の canvas に一度だけ描く。
    // 毎フレーム画面全体の背景を描き直さずに済むので、1 フレームの塗りが大きく減る（見た目は同じ）
    const bg = document.createElement('canvas');
    bg.className = 'game-bg';
    bg.setAttribute('aria-hidden', 'true');
    canvas.parentElement?.insertBefore(bg, canvas);
    this.bg = bg;
    // オンライン対戦の相手のパネル（点数などが変わったときだけ描き直す）。背景と手前の間に置く
    const hud = document.createElement('canvas');
    hud.className = 'game-bg game-hud';
    hud.setAttribute('aria-hidden', 'true');
    canvas.parentElement?.insertBefore(hud, canvas);
    this.hud = hud;
    this.ctx = canvas.getContext('2d')!;
    // Web フォントが後から読み込まれたら、前もって描いておいた文字の絵を作り直す
    document.fonts?.addEventListener?.('loadingdone', this.onFonts);
    this.makePatterns();
    this.resize();
    // 録画用の canvas（OffscreenCanvas）は画面に置かないので、大きさの変化は見ない
    if (typeof (canvas as { getBoundingClientRect?: unknown }).getBoundingClientRect === 'function') new ResizeObserver(() => this.resize()).observe(canvas);
  }

  // ---------- レイアウト ----------

  resize() {
    // 高解像度の端末でも描く量を抑える（3倍だと1フレームの塗りが多すぎて、叩いた処理が遅れることがある）
    // オンライン対戦で相手のレーンも描くときは、描く量が増えるので解像度を少し下げる
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.dpr = Math.min(this.opponents.length ? 2 : 3, this.dprCap, pixelRatio());
    // （スキンでも、字（曲名・ジャンル・ネームプレート）がぼやけないように、端末の細かさのまま描く。重いときは自動調整で下げる）
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);

    // 太鼓の達人の画面（16:9）の比率を固定して中央に置き、余った部分は黒帯
    this.s = Math.min(w / REF_W, h / REF_H);
    this.ox = (w - REF_W * this.s) / 2;
    this.oy = (h - REF_H * this.s) / 2;
    this.vis = { x0: 0, y0: 0, x1: REF_W, y1: REF_H };
    this.frame = { x: this.ox, y: this.oy, s: this.s };
    if (this.preview) {
      // エディタのプレビュー: レーンの帯（左のパネル〜右端）だけを、幅いっぱいに縮小して出す
      this.s = w / REF_W;
      this.ox = 0;
      this.oy = -PV_TOP * this.s;
      this.vis = { x0: 0, y0: PV_TOP, x1: REF_W, y1: PV_BOTTOM };
      this.frame = { x: 0, y: this.oy, s: this.s };
    }
    const s = this.s;
    if (this.broadcast) {
      // 動画用の画面: 描く座標はそのままで、全体を下へずらす（レーンより上は -BC_DY まで使える）
      this.oy += BC_DY * s;
      this.vis = { x0: 0, y0: -BC_DY, x1: REF_W, y1: REF_H - BC_DY };
    }

    // タッチ用の叩き分け（画面 px）: 画面の横の位置だけで決める。中央の帯＝ドン、左右の端＝カッ。
    // 帯の幅は donWidth（画面の幅に対する割合）。上下の位置は関係ない（レーンの上を叩いても同じ）
    this.pad = { x: w / 2, top: this.sy(TEXT_BOTTOM), half: (w * this.donWidth) / 2, w, h };

    this.layout = {
      w, h,
      laneY: this.sy(LANE_TOP),
      laneH: (TEXT_BOTTOM - LANE_TOP) * s,
      judgeX: this.sx(JX),
      drumX: this.pad.x,
      drumHalf: this.pad.half,
      drumY: this.drum().cy,
      drumRY: this.drum().ry,
      restBottom: this.restZone ? this.sy(LANE_TOP) : 0,
      top: { x: this.ox, y: this.oy, w: REF_W * s, h: this.sy(LANE_TOP) - this.oy },
      bottom: { x: this.ox, y: this.sy(TEXT_BOTTOM), w: REF_W * s, h: this.sy(this.vis.y1) - this.sy(TEXT_BOTTOM) },
    };
    for (const c of Object.values(this.burstSprites)) { c.width = 0; c.height = 0; }
    this.burstSprites = {};
    this.dropSprites();
    this.padFlash = null;
    this.buildBackground();
    if (this.hud) {
      // 相手がいないときは HUD の大きさを 0 にしてメモリを空ける
      const on = this.opponents.length > 0;
      this.hud.width = on ? this.canvas.width : 0;
      this.hud.height = on ? this.canvas.height : 0;
      this.hud.style.display = on ? '' : 'none';
    }
    this.hudKeys.clear();
  }

  /** 絵の細かさ（端末のピクセルに対する倍率）の上限。コマが落ちるときだけ下げる。変えたら resize() */
  dprCap = 3;

  /** 観戦（自分のレーンを描かず、参加している人だけを上から並べる） */
  spectate = false;

  /** 背景の動画（BGMOVIE）を流している。ゴーゴーの上の点滅を出さない（花火は出す） */
  movie = false;
  /** アトリエの背景の明るさ（設定の「動画の明るさ」。playmode が決める） */
  bgBright = 1;

  /** エディタのプレビュー（レーンの帯だけを幅いっぱいに出す）。変えたら resize() */
  preview = false;

  /** 動画用の画面（レーンを下に寄せ、上の曲の情報などは別に重ねる）。変えたら resize() */
  broadcast = false;
  /** 16:9 の枠（画面 px。左上と倍率） */
  frame = { x: 0, y: 0, s: 1 };

  /** プレイ画面のスキン（アトリエ）。null ならいつもの絵 */
  private skinObj: AtelierSkin | null = null;
  get skin() {
    return this.skinObj;
  }
  set skin(t: AtelierSkin | null) {
    if (t === this.skinObj) return;
    const was = !!this.skinObj;
    this.skinObj = t;
    // スキンの有無で絵の細かさの上限が変わる
    if (was !== !!t) this.resize();
  }
  /** 自己ベスト */
  prevBest: number | null = null;
  /** ネームプレートの称号と名前 */
  plate: { title: string; name: string; profile?: PlateStyle } = { title: 'TJAtelier テストプレイ', name: 'プレイヤー' };
  /** 後ろに置く、動かない背景の canvas */
  get background() {
    return this.bg;
  }
  /** 今の画面をスキンで描くか（ひとりで遊ぶふつうの画面。背景の動画があれば、その所の背景は描かない） */
  private get skinOn() {
    return !!this.skin?.ready && !this.broadcast && !this.preview && !this.spectate;
  }
  /** 動画用の画面で、レーンと左のパネルだけスキンで描くか */
  private get skinLane() {
    return !!this.skin?.ready && (this.broadcast || this.preview) && !this.spectate && !this.opponents.length;
  }

  /** 背景の動画の出し方（'' = 動画なし）。変えたら resize() で背景を描き直す */
  videoMode: '' | 'full' | 'bottom' = '';

  /** 観戦のとき: 画面に入る音符・小節線の位置だけ求める（自分のレーンは描かない） */
  private computeVis(game: Game, bars: Course['bars'], now: number, right: number) {
    const far = right * 1.5;
    this.visBars.length = 0;
    for (const b of bars) {
      const x = this.xOf(b.time, b.beat, b, now);
      if (x >= LANE_X && x <= far) this.visBars.push(x);
    }
    const vis = this.visNotes;
    vis.length = 0;
    const states = game.states;
    for (let i = states.length - 1; i >= 0; i--) {
      if (states[i].skip) continue;
      const n = states[i].note;
      const x = this.xOf(n.time, n.beat, n, now);
      const endX = n.endTime !== undefined ? this.xOf(n.endTime, n.endBeat, n, now) : x;
      if (endX < LANE_X - 120 || x > far + 120) continue;
      vis.push(i, x, endX);
    }
  }

  /** 曲の終わりの帯（Failed... / Clear! / Fullcombo!! / Perfect!!!） */
  private drawEnd(V: Rect, wall: number) {
    const f = this.endFx;
    if (!f) return;
    if (f.fade) {
      // 帯が出そろった頃（1.6 秒）に消し始める
      const k = 1 - (wall - f.t - Math.min(1600, END_HOLD[f.kind])) / 400;
      if (k <= 0) return;
      if (k < 1) {
        const ctx = this.ctx;
        ctx.save();
        ctx.globalAlpha *= k;
        drawEndFx(ctx, f.kind, wall - f.t, { x0: LANE_X, x1: V.x1, top: LANE_TOP, bottom: LANE_BOTTOM, vx0: V.x0, vy0: V.y0, vx1: V.x1, vy1: V.y1 });
        ctx.restore();
        return;
      }
    }
    drawEndFx(this.ctx, f.kind, wall - f.t, { x0: LANE_X, x1: V.x1, top: LANE_TOP, bottom: LANE_BOTTOM, vx0: V.x0, vy0: V.y0, vx1: V.x1, vy1: V.y1 });
  }

  /** 相手の段の位置（上の端）と縮める割合 */
  private rowGeom(n: number) {
    const rowH = TEXT_BOTTOM - LANE_TOP + 12;
    const gap = 8;
    // 観戦のときは、自分のレーンの場所から並べる
    const top0 = this.spectate ? LANE_TOP - 6 : TEXT_BOTTOM + 12;
    const k = Math.min(1, (REF_H - top0) / (this.opponents.length * (rowH + gap)));
    return { top: top0 + n * (rowH + gap) * k, k, rowH };
  }

  /** 相手のパネルを、数が変わったものだけ HUD に描き直す */
  private updateHud() {
    const h = this.hud;
    if (!h) return;
    const hc = h.getContext('2d')!;
    for (let n = 0; n < this.opponents.length; n++) {
      const o = this.opponents[n];
      const no = this.spectate ? n + 1 : n + 2;
      const key = `${no}|${o.name}|${o.score}|${o.combo}|${o.good}|${o.ok}|${o.bad}|${Math.round(o.gauge)}|${o.status}`;
      if (this.hudKeys.get(o.id) === key) continue;
      this.hudKeys.set(o.id, key);
      const { top, k, rowH } = this.rowGeom(n);
      hc.setTransform(this.dpr * this.s, 0, 0, this.dpr * this.s, this.dpr * this.ox, this.dpr * this.oy);
      hc.translate(0, top);
      hc.scale(k, k);
      hc.translate(0, -(LANE_TOP - 6));
      hc.clearRect(0, LANE_TOP - 6, LANE_X, rowH);
      const prev = this.ctx;
      this.ctx = hc;
      try {
        this.paintOppPanel(o, no, 0);
      } finally {
        this.ctx = prev;
      }
      // タッチ用の太鼓（半透明）はパネルの上にも重ねる（背景の太鼓がパネルに隠れないように）
      if (this.touch && this.padVisible) {
        hc.save();
        hc.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        hc.beginPath();
        hc.rect(this.ox, this.oy + top * this.s, LANE_X * k * this.s, rowH * k * this.s);
        hc.clip();
        this.drawPadShape(hc);
        hc.restore();
      }
    }
  }

  /** レーンの動かない部分（黒い枠・濃い灰色の本体・音符文字の帯） */
  private paintLaneBase(c: CanvasRenderingContext2D, right: number, own = false) {
    const top = own ? this.laneTop : LANE_TOP;
    c.fillStyle = '#000';
    if (this.laneSeeThrough) {
      // 後ろに動画・画像があるとき: 音符が流れる所は毎フレーム薄く塗る（drawLane）ので、ここでは縁だけ
      c.fillRect(LANE_X - 6, LANE_TOP - 8, right - LANE_X + 6, top - LANE_TOP + 8);
      c.fillRect(LANE_X - 6, top, 6, TEXT_BOTTOM - top + 4);
      c.fillRect(LANE_X, TEXT_BOTTOM, right - LANE_X, 4);
    } else {
      c.fillRect(LANE_X - 6, LANE_TOP - 8, right - LANE_X + 6, TEXT_BOTTOM - LANE_TOP + 12);
      c.fillStyle = '#1b2025';
      c.fillRect(LANE_X, top, right - LANE_X, LANE_BOTTOM - top);
    }
    // エディタの見本では、音符文字の帯を目立たない暗い色にする
    c.fillStyle = this.preview ? '#242a30' : '#5d6f7a';
    c.fillRect(LANE_X, LANE_BOTTOM, right - LANE_X, TEXT_BOTTOM - LANE_BOTTOM);
    c.fillStyle = '#000';
    c.fillRect(LANE_X, LANE_BOTTOM, right - LANE_X, 4);
  }

  /** 後ろに動画・画像があるとき、音符が流れる所を薄くする（不透明度） */
  private get laneSeeThrough() {
    return this.videoMode === 'full' && !this.preview;
  }

  /** 自分のレーンの上端。動画用の画面では上にゲージが無いので、左のパネルの上端まで伸ばす */
  private get laneTop() {
    return this.broadcast ? LANE_TOP - 6 : LANE_TOP;
  }

  /**
   * 背景の canvas を隠してよいか: スキンで、背景の canvas が黒で塗っただけのとき（後ろの .play も黒なので、見た目は同じ）。
   * スキンでも、太鼓・指置きの帯・背景の動画や画像があるときは今までどおり重ねる
   */
  private bgHidable() {
    const bg = this.bg;
    if (this.forceLayer || !bg || bg.width !== this.canvas.width || bg.height !== this.canvas.height) return false;
    return this.bgBlack && this.skinOn && !this.videoMode;
  }

  private showBg(on: boolean) {
    if (on === this.bgShown || !this.bg) return;
    this.bgShown = on;
    this.bg.style.display = on ? '' : 'none';
  }

  /**
   * 開発用: 時計と乱数を止めて 1 枚描く（layer = 背景の canvas を必ず出す、false なら隠せるときは隠す）。
   * 止めたプレイ画面で、両方のスクリーンショットを撮って比べるのに使う
   */
  debugDraw(game: Game, course: Course, now: number, info: PlayInfo, layer: boolean, wall: number) {
    const realNow = performance.now;
    const realRandom = Math.random;
    let seed = 12345;
    performance.now = () => wall;
    Math.random = () => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed / 4294967296;
    };
    try {
      this.forceLayer = layer;
      this.draw(game, course, now, info);
      return { bgBlack: this.bgBlack, bgShown: this.bgShown };
    } finally {
      this.forceLayer = false;
      performance.now = realNow;
      Math.random = realRandom;
    }
  }

  /** 動かない背景を一度だけ描いておく（毎フレームはこれをコピーするだけ） */
  private buildBackground() {
    const bg = this.bg ?? document.createElement('canvas');
    bg.width = this.canvas.width;
    bg.height = this.canvas.height;
    const c = bg.getContext('2d')!;
    const vm = this.videoMode;
    c.clearRect(0, 0, bg.width, bg.height);
    // 背景の動画を全面に出すときは、後ろの動画が見えるように塗らない
    if (vm !== 'full') {
      c.fillStyle = this.preview ? PV_GAP : '#000';
      c.fillRect(0, 0, bg.width, bg.height);
    }
    c.setTransform(this.dpr * this.s, 0, 0, this.dpr * this.s, this.dpr * this.ox, this.dpr * this.oy);
    c.save();
    const V = this.vis;
    c.beginPath();
    c.rect(V.x0, V.y0, V.x1 - V.x0, V.y1 - V.y0);
    c.clip();
    this.bgBlack = false;
    if (this.skinOn) {
      // 背景の動画を下だけに出すとき: レーンより下を透かす
      if (vm === 'bottom') c.clearRect(V.x0, TEXT_BOTTOM, V.x1 - V.x0, V.y1 - TEXT_BOTTOM);
      c.restore();
      this.finishBackground(c, bg);
      // 黒で塗っただけ（太鼓・指置きの帯も描いていない）なら、後ろの黒と同じ
      this.bgBlack = !vm && !this.preview && !(this.touch && this.padVisible && !this.broadcast) && !this.restZone;
      return;
    }
    if (this.broadcast) { if (vm !== 'full') this.paintBroadcastBackground(c, V); }
    else if (vm) this.paintVideoBackground(c, V, vm);
    else this.paintPlainBackground(c, V);
    if (!this.spectate) {
      // 動画の上では、レーンを少し透かす
      c.globalAlpha = vm === 'full' ? 0.78 : 1;
      // エディタの見本: レーンの下は、エディタのすき間と同じほぼ黒にする
      if (this.preview) {
        c.fillStyle = PV_GAP;
        c.fillRect(V.x0, TEXT_BOTTOM, V.x1 - V.x0, V.y1 - TEXT_BOTTOM);
      }
      if (!this.skinLane) this.paintLaneBase(c, V.x1, true);
      c.globalAlpha = 1;
    }
    // オンライン対戦の相手のレーンの動かない部分
    for (let n = 0; n < this.opponents.length; n++) {
      const { top, k } = this.rowGeom(n);
      c.save();
      c.translate(0, top);
      c.scale(k, k);
      c.translate(0, -(LANE_TOP - 6));
      c.globalAlpha = vm === 'full' ? 0.78 : 1;
      this.paintLaneBase(c, V.x1 / k);
      c.restore();
    }
    this.finishBackground(c, bg);
  }

  /** 動画用の画面の背景（暗い地に、斜めの細い線と、ぼんやりした色） */
  private paintBroadcastBackground(c: CanvasRenderingContext2D, V: Rect) {
    // アトリエ: 塗らずに透かし、後ろの画面（#play）に敷いたアトリエの背景を見せる
    if (document.body.classList.contains('at')) {
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, c.canvas.width, c.canvas.height);
      c.restore();
      return;
    }
    c.fillStyle = '#16191c';
    c.fillRect(V.x0, V.y0, V.x1 - V.x0, V.y1 - V.y0);
    for (const [x, y, r, col] of [[V.x1 * 0.78, V.y0 + 180, 900, 'rgba(60,110,140,0.28)'], [V.x0 + 140, V.y1 - 80, 700, 'rgba(120,50,90,0.22)']] as const) {
      const g = c.createRadialGradient(x, y, 10, x, y, r);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(V.x0, V.y0, V.x1 - V.x0, V.y1 - V.y0);
    }
  }

  /** 背景の動画があるとき: 全面なら塗らない、上だけなら上を空けて下はふつうの床 */
  private paintVideoBackground(c: CanvasRenderingContext2D, V: Rect, vm: 'full' | 'bottom') {
    if (vm === 'full') return;
    // 下だけ: レーンより上はいつもの背景、レーンの下（床の所）を透かして動画を見せる
    this.paintPlainBackground(c, V);
    c.clearRect(V.x0, TEXT_BOTTOM, V.x1 - V.x0, V.y1 - TEXT_BOTTOM);
  }

  private paintPlainBackground(c: CanvasRenderingContext2D, V: Rect) {
    // 上: 濃紺
    const tg = c.createLinearGradient(0, V.y0, 0, LANE_TOP);
    tg.addColorStop(0, '#172a37');
    tg.addColorStop(1, '#0e1820');
    c.fillStyle = tg;
    c.fillRect(V.x0, V.y0, V.x1 - V.x0, LANE_TOP - V.y0);
    // 下: 暗い床
    const top = TEXT_BOTTOM;
    const bot = V.y1;
    const g = c.createLinearGradient(0, top, 0, bot);
    g.addColorStop(0, '#0f1b24');
    g.addColorStop(1, '#070a0d');
    c.fillStyle = g;
    c.fillRect(V.x0, top, V.x1 - V.x0, bot - top);
    // 全体に三角メッシュ（曲えらびと同じ模様。画面 1px ≒ 2.9）
    paintMesh(c, V.x0, V.y0, V.x1 - V.x0, V.y1 - V.y0, 200, 2.9);
    // ぼんやりした青い光
    const hz = top + 40;
    const vx = (V.x0 + V.x1) / 2;
    for (const [x, y, r] of [[V.x0 + 260, hz + 10, 260], [V.x1 - 380, hz + 30, 320], [vx, hz - 20, 200]] as const) {
      const lg = c.createRadialGradient(x, y, 8, x, y, r);
      lg.addColorStop(0, 'rgba(90,180,214,0.18)');
      lg.addColorStop(1, 'rgba(90,180,214,0)');
      c.fillStyle = lg;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }

  private finishBackground(c: CanvasRenderingContext2D, bg: HTMLCanvasElement) {
    c.restore(); // 16:9 の枠の切り抜きを外す（太鼓は黒帯の上まで描く）
    // タッチ用の太鼓（画面 px の座標系）
    if (this.touch && this.padVisible && !this.broadcast) {
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawPadShape(c);
    }
    // 指置きの帯（動かないので背景に描いておく）
    if (this.restZone) {
      c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const prev = this.ctx;
      this.ctx = c;
      try {
        this.drawRest();
      } finally {
        this.ctx = prev;
      }
    }
    this.bg = bg;
  }

  /**
   * 毎フレーム同じ絵になる部分（左のパネル・曲名・ゲージの枠）は、一度だけ別の canvas に描いておき、
   * 毎フレームはそれを貼るだけにする。端末のピクセルの位置まで同じになるように描くので、見た目は変わらない
   */
  private gogoGrad: CanvasGradient | null = null;
  private gogoGrads = new Map<number, CanvasGradient>();
  private gogoGradRight = 0;
  private sprites = new Map<string, { c: HTMLCanvasElement; dx: number; dy: number; x0: number; y0: number }>();

  /** 中身がときどき変わる絵（ゲージの目盛りなど）。変わったときだけ描き直して、毎フレームは貼るだけ */
  private slots = new Map<string, { key: string; c: HTMLCanvasElement; dx: number; dy: number }>();
  /** 粒の絵（塵・火花・きらきら）。1 粒ずつ形を描く代わりに、これを大きさを変えて貼る */
  private particles = new Map<string, { c: HTMLCanvasElement; unit: number }>();

  /** 前もって描いた絵を全部手放す（iPhone はキャンバスの大きさを 0 にしないとメモリがすぐ空かない） */
  private onFonts = () => {
    this.dropSprites();
    clearTextCache();
  };

  private dropSprites() {
    for (const sp of this.sprites.values()) { sp.c.width = 0; sp.c.height = 0; }
    this.sprites.clear();
    for (const sp of this.slots.values()) { sp.c.width = 0; sp.c.height = 0; }
    this.slots.clear();
    for (const sp of this.particles.values()) { sp.c.width = 0; sp.c.height = 0; }
    this.particles.clear();
    this.gaugeFx = null;
  }

  /**
   * drawSprite と同じく端末のピクセルの位置まで合わせて描くが、絵は id ごとに 1 枚だけ持ち、key が変わったら描き直す。
   * zoom を渡すと、(cx, cy) を中心に拡大して貼る
   */
  private drawSlot(id: string, key: string, x: number, y: number, w: number, h: number, paint: () => void, zoom?: { k: number; cx: number; cy: number }) {
    const sc = this.dpr * this.s;
    const full = `${key}|${x}|${y}|${w}|${h}|${this.canvas.width}x${this.canvas.height}|${this.ox}|${this.oy}`;
    let sp = this.slots.get(id);
    if (!sp || sp.key !== full) {
      const dx = Math.floor(this.dpr * (this.s * x + this.ox));
      const dy = Math.floor(this.dpr * (this.s * y + this.oy));
      const c = sp?.c ?? document.createElement('canvas');
      const cw = Math.ceil(w * sc) + 2;
      const ch = Math.ceil(h * sc) + 2;
      if (c.width !== cw || c.height !== ch) {
        c.width = cw;
        c.height = ch;
      }
      const g = c.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, cw, ch);
      g.setTransform(sc, 0, 0, sc, this.dpr * this.ox - dx, this.dpr * this.oy - dy);
      const prev = this.ctx;
      this.ctx = g;
      try {
        paint();
      } finally {
        this.ctx = prev;
      }
      sp = { key: full, c, dx, dy };
      this.slots.set(id, sp);
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (zoom && zoom.k !== 1) {
      const px = this.dpr * (this.s * zoom.cx + this.ox);
      const py = this.dpr * (this.s * zoom.cy + this.oy);
      ctx.drawImage(sp.c, px + (sp.dx - px) * zoom.k, py + (sp.dy - py) * zoom.k, sp.c.width * zoom.k, sp.c.height * zoom.k);
    } else ctx.drawImage(sp.c, sp.dx, sp.dy);
    ctx.restore();
  }

  /** 粒の絵（丸・星）。r0 = 作っておく大きさ（半径）。unit = 半径 1 あたりの、貼るときの一辺の長さ */
  private particle(kind: 'dot' | 'star', color: string, r0: number) {
    const sc = this.dpr * this.s;
    const key = `${kind}|${color}|${r0}|${sc.toFixed(4)}`;
    let sp = this.particles.get(key);
    if (!sp) {
      const half = Math.ceil(r0 * sc) + 2;
      const c = document.createElement('canvas');
      c.width = c.height = half * 2;
      const g = c.getContext('2d')!;
      g.setTransform(sc, 0, 0, sc, half, half);
      g.fillStyle = color;
      if (kind === 'star') star(g, 0, 0, r0);
      else {
        g.beginPath();
        g.arc(0, 0, r0, 0, Math.PI * 2);
        g.fill();
      }
      sp = { c, unit: (half * 2) / sc / r0 };
      this.particles.set(key, sp);
    }
    return sp;
  }

  private drawSprite(key: string, x: number, y: number, w: number, h: number, paint: () => void, alpha = 1) {
    const sc = this.dpr * this.s;
    const k = `${key}|${this.canvas.width}x${this.canvas.height}`;
    let sp = this.sprites.get(k);
    if (!sp) {
      if (this.sprites.size > 24) this.sprites.clear();
      const dx = Math.floor(this.dpr * (this.s * x + this.ox));
      const dy = Math.floor(this.dpr * (this.s * y + this.oy));
      const c = document.createElement('canvas');
      c.width = Math.ceil(w * sc) + 2;
      c.height = Math.ceil(h * sc) + 2;
      const g = c.getContext('2d')!;
      g.setTransform(sc, 0, 0, sc, this.dpr * this.ox - dx, this.dpr * this.oy - dy);
      const prev = this.ctx;
      this.ctx = g;
      try {
        paint();
      } finally {
        this.ctx = prev;
      }
      sp = { c, dx, dy, x0: x, y0: y };
      this.sprites.set(k, sp);
    }
    // 作った後で位置が変わったら（#JPOSSCROLL で判定枠が動いたときなど）、その分ずらして貼る
    const ox = Math.round(this.dpr * this.s * (x - sp.x0));
    const oy = Math.round(this.dpr * this.s * (y - sp.y0));
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (alpha !== 1) ctx.globalAlpha *= alpha;
    ctx.drawImage(sp.c, sp.dx + ox, sp.dy + oy);
    ctx.restore();
  }

  private sx(x: number) { return x * this.s + this.ox; }
  private sy(y: number) { return y * this.s + this.oy; }

  private makePatterns() {
    // 上部: 青海波（せいがいは）模様
    const t = document.createElement('canvas');
    t.width = 120;
    t.height = 60;
    const c = t.getContext('2d')!;
    c.fillStyle = '#e43b55';
    c.fillRect(0, 0, 120, 60);
    const wave = (x: number, y: number) => {
      for (let i = 4; i >= 1; i--) {
        c.beginPath();
        c.arc(x, y, i * 14, Math.PI, 0);
        c.fillStyle = i % 2 ? '#ef6b80' : '#e43b55';
        c.fill();
      }
    };
    for (const [x, y] of [[0, 30], [120, 30], [60, 60], [0, 90], [120, 90], [60, 0], [-60, 60], [180, 60]]) wave(x, y);
    this.topTile = t;
    void this.topTile;
    this.topPattern = this.ctx.createPattern(t, 'repeat');

    // 下の帯: 色違いの市松
    const b = document.createElement('canvas');
    b.width = 400;
    b.height = 66;
    const d = b.getContext('2d')!;
    const cols = ['#d6402c', '#f0b431', '#1d4d55'];
    for (let i = 0; i < 3; i++) {
      d.fillStyle = cols[i];
      d.fillRect(i * 133.4, 0, 134, 66);
      d.strokeStyle = 'rgba(255,255,255,0.18)';
      d.lineWidth = 3;
      for (let k = 0; k < 4; k++) {
        d.beginPath();
        d.arc(i * 133.4 + 66, 66, 18 + k * 14, Math.PI, 0);
        d.stroke();
      }
    }
    this.bandTile = b;
    void this.bandTile;
  }

  // ---------- 演出の受け口 ----------

  pushJudge(e: JudgeEvent) {
    const now = performance.now();
    // 叩かずに通り過ぎた音符（見逃し）は、判定は不可でも判定枠の上に「不可」を出さない
    if (!e.missed) this.judgeFx = { judge: e.judge, t: now };
    if (e.judge !== 'bad') {
      this.bursts.push({ t: now, judge: e.judge, big: isBig(e.note.type) });
      this.flyers.push({ t: now, note: e.note });
      if (this.bursts.length > 6) this.bursts.shift();
      if (this.flyers.length > 24) this.flyers.shift();
    }
  }

  pushRoll(s: NoteState) {
    const balloon = s.note.type === 'balloon';
    const hits = s.note.hits ?? 5;
    this.rollFx = { count: s.count, t: performance.now(), balloon, hits };
    if (balloon && s.count >= hits) {
      // 割れた: 虹を出す
      this.rainbow = performance.now();
      this.rollFx = null;
    }
    if (s.note.type !== 'balloon') this.flyers.push({ t: performance.now(), note: { ...s.note, type: s.note.type === 'bigRoll' ? 'bigDon' : 'don' } });
  }

  pushHit(kind: HitKind, side: 'L' | 'R') {
    this.flashes.push({ kind, side, t: performance.now() });
    if (this.flashes.length > 8) this.flashes.shift();
  }

  /** 曲の終わりの帯（クリア成功・クリア失敗・フルコンボ・全良） */
  private endFx: { kind: EndKind; t: number; fade?: boolean } | null = null;
  /** 譜面分岐が変わった */
  private branchFx: { from: number; to: number; t: number; at: number } | null = null;
  /** at = 区間の始まりの時刻 */
  pushBranch(from: number, to: number, at = 0) {
    if (from !== to) this.branchFx = { from, to, t: performance.now(), at };
  }
  /** 帯を出す。見せる長さ（ms）を返す */
  /** fade: 帯を見せきったら消す（#END の後ろの音符が、その後に流れてくるのが見えるように） */
  showEnd(kind: EndKind, fade = false) {
    this.endFx = { kind, t: performance.now(), fade };
    return this.endHoldFor(kind);
  }
  /** アトリエの演出（失敗も含めて、レーンの上に自分で描く） */
  get atelierEnd() {
    return this.skinOn || this.skinLane;
  }
  /** showEnd が返す、演出を見せる長さ（演出は始めない） */
  endHoldFor(kind: EndKind) {
    // アトリエ: 板が開いてから少し見せる
    if (this.atelierEnd) return 3600;
    return END_HOLD[kind];
  }

  reset() {
    this.skin?.reset();
    this.endFx = null;
    this.branchFx = null;
    // 曲ごとの絵（曲名・難易度のパネル）は曲が変わると使わないので手放す。
    // iPhone はキャンバスのメモリに上限があり、たまると画面が描けなくなって落ちる
    for (const [k, sp] of this.sprites) {
      if (k.startsWith('title:') || k.startsWith('panel:') || !k.endsWith(`|${this.canvas.width}x${this.canvas.height}`)) {
        sp.c.width = 0;
        sp.c.height = 0;
        this.sprites.delete(k);
      }
    }
    this.bursts = [];
    this.flyers = [];
    this.flashes = [];
    this.judgeFx = null;
    this.banner = null;
    this.rollFx = null;
    this.lastCombo = 0;
    this.lastScore = 0;
    this.scoreFx = null;
    this.fireworks = [];
    this.wasGogo = false;
    this.rainbow = null;
    this.sparkles = [];
  }

  // ---------- 描画 ----------

  /** 判定枠の中心（#JPOSSCROLL で動く） */
  private jx = JX;
  /** #HBSCROLL のときの今の拍の位置（null ならふつうの流れ方） */
  private beatNow: number | null = null;
  private scrollMode: Course['scrollMode'] = undefined;

  /**
   * 音符・小節線の x。ふつうは音符ごとの BPM・SCROLL の速さで流れる。
   * #HBSCROLL は拍の数の差で決め、音符ごとの SCROLL を掛ける（BPM が変わるとレーン全体の速さが変わる）
   */
  private xOf(time: number, beat: number | undefined, n: { bpm: number; scroll: number }, now: number) {
    return this.jx + scrollAheadV(this.scrollMode, time, n.bpm, n.scroll, beat, now, this.beatNow) * (MEASURE_PX / 4) * this.speed;
  }
  /** 複素数の #SCROLL の縦のずれ（＋で下。虚部が正なら下から、負なら上から流れてくる） */
  private yOf(time: number, beat: number | undefined, n: { bpm: number; scrollY?: number }, now: number) {
    if (!n.scrollY) return 0;
    return scrollBaseV(this.scrollMode, time, n.bpm, beat, now, this.beatNow) * n.scrollY * (MEASURE_PX / 4) * this.speed;
  }
  /** 今の譜面に縦に流れる #SCROLL があるか（あれば、レーンの外まで描く） */
  private hasY = false;
  /** 今の譜面に譜面分岐があるか */
  private hasBranch = false;
  private hasYOf: Course | null = null;
  /** 画面に入る音符・小節線の目次（ふつうの流れ方の譜面だけ。null なら全部を見て描く） */
  private laneVis: { notes: VisibleIndex; bars: VisibleIndex } | null = null;
  private laneVisKey: { states: unknown; course: Course; speed: number; right: number; plain: boolean } | null = null;
  /** 自分のレーンの目次（譜面・速さ・画面の大きさが変わったら作り直す） */
  private laneVisFor(game: Game, course: Course, right: number) {
    const k = this.laneVisKey;
    if (k && k.states === game.states && k.course === course && k.speed === this.speed && k.right === right) return this.laneVis;
    const plain = this.speed > 0 && Number.isFinite(this.speed) && plainScroll(course);
    this.laneVisKey = { states: game.states, course, speed: this.speed, right, plain };
    this.laneVis = null;
    if (plain) {
      const [lo, hi] = jposRange(course.jpos);
      const jxMin = JX + lo * JPOS_SCALE;
      const jxMax = JX + hi * JPOS_SCALE;
      const ppb = (MEASURE_PX / 4) * this.speed;
      this.laneVis = {
        notes: new VisibleIndex(game.states.map((st) => st.note), ppb, LANE_X - 120, right + 120, jxMin, jxMax),
        bars: new VisibleIndex(course.bars, ppb, LANE_X, right, jxMin, jxMax),
      };
    }
    return this.laneVis;
  }

  draw(game: Game, course: Course, now: number, info: PlayInfo) {
    const bars = course.bars;
    const ctx = this.ctx;
    const wall = performance.now();
    this.jx = JX + jposAt(course.jpos, now) * JPOS_SCALE;
    this.beatNow = course.beatPoints?.length ? beatAt(course.beatPoints, now) : null;
    this.scrollMode = this.beatNow !== null ? course.scrollMode : undefined;
    if (this.hasYOf !== course) {
      this.hasYOf = course;
      this.hasBranch = !!course.branches?.length;
      this.hasY = course.notes.some((n) => n.scrollY) || course.bars.some((b) => b.scrollY);
    }
    const st = game.stats;

    if (st.combo > this.lastCombo) {
      this.comboPop = wall;
      if (st.combo % 100 === 0) this.banner = { combo: st.combo, t: wall };
    }
    this.lastCombo = st.combo;
    if (st.score > this.lastScore) this.scoreFx = { add: st.score - this.lastScore, t: wall };
    this.lastScore = st.score;

    const gogo = course.gogo.some(([a, b]) => now >= a && now < b);
    if (gogo && !this.wasGogo) {
      this.startFireworks(wall);
      // 前の演出は消して、最初からやり直す（短い間隔のゴーゴーでも、始まるたびにはっきり点滅して見えるように）
      this.gogoStartWall = wall;
      this.gogoFlashWall = wall;
    }
    this.wasGogo = gogo;

    // 背景は後ろの canvas に描いてあるので、手前は消すだけ
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    // 重ねる canvas を減らす: 背景の canvas が後ろの黒と同じ絵なら隠す
    this.showBg(!this.bgHidable());
    if (this.skinOn || this.skinLane) {
      this.drawSkin(game, course, now, wall, info, this.skinLane);
      return;
    }
    ctx.setTransform(this.dpr * this.s, 0, 0, this.dpr * this.s, this.dpr * this.ox, this.dpr * this.oy);
    ctx.save();
    const V = this.vis;
    ctx.beginPath();
    ctx.rect(V.x0, V.y0, V.x1 - V.x0, V.y1 - V.y0);
    ctx.clip();
    const bc = this.broadcast;

    const pv = this.preview;
    if (!bc && !pv) {
      this.drawTop(V, gogo, wall);
      this.drawTitle(info);
    }
    if (this.spectate) {
      // 観戦: 自分のレーンは無く、参加している人のレーンを上から並べる
      this.drawOpponents(V, game, course, now, wall);
      ctx.font = `900 40px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      outlinedText(ctx, '観戦中', 150, LANE_TOP - 70, '#fff', '#3a1300', 8);
      ctx.restore();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    // オンライン対戦では下は相手のレーンなので、花びら・花火は描かない
    if (!this.opponents.length && !bc && !pv) {
      this.drawFireworks(wall);
    }
    this.drawLane(V, game, bars, now, gogo, wall, undefined, this.laneVisFor(game, course, V.x1));
    if (this.opponents.length) {
      this.drawOpponents(V, game, course, now, wall);
    }
    this.drawBursts(wall);
    this.drawPanel(st.score, st.combo, info, wall);
    // オンライン対戦: 自分の良・可・不可もパネルに出す
    if (this.opponents.length) {
      this.drawLayer('own-counts', `${st.good}|${st.ok}|${st.bad}`, 150, LANE_TOP + 60, 190, 116, () => this.paintCounts(st.good, st.ok, st.bad));
    }
    if (!bc && !pv) this.drawGauge(st.gauge, wall, game.clearLine);
    this.drawRollBubble(wall, bc);
    this.drawJudgeText(wall);
    if (!bc) {
      this.drawFlyers(wall);
      this.drawSparkles(wall);
      this.drawRainbow(wall);
    }
    if (!bc && !pv) {
      this.drawBanner(wall);
      this.drawLyric(V, course, now);
    }
    if (!pv) this.drawEnd(V, wall);
    ctx.restore();
    if (this.touch && !bc && !pv) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawPad(wall);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** スキンのレーンの分岐の色（分岐の区間の始まりの小節線が判定枠に来たら、0.2 秒で切り替える。OpenTaiko の TYPE-B に合わせる） */
  private skinBranch(game: Game, now: number) {
    if (!this.hasBranch) return null;
    let fx = this.branchFx;
    if (fx && (now - fx.at > 1 || game.branch !== fx.to)) fx = this.branchFx = null;
    if (!fx) return { cur: game.branch, from: game.branch, p: 1 };
    const p = Math.max(0, Math.min(1, (now - fx.at) / 0.2));
    return { cur: fx.to, from: fx.from, p };
  }

  /** スキンで 1 フレーム描く（1920×1080 の座標を、この画面の基準座標に合わせて縮める） */
  private drawSkin(game: Game, course: Course, now: number, wall: number, info: PlayInfo, laneOnly = false) {
    const ctx = this.ctx;
    const k = REF_W / TW;
    ctx.setTransform(this.dpr * this.s, 0, 0, this.dpr * this.s, this.dpr * this.ox, this.dpr * this.oy);
    ctx.save();
    ctx.beginPath();
    const V = this.vis;
    if (laneOnly) ctx.rect(V.x0, V.y0, V.x1 - V.x0, V.y1 - V.y0);
    else ctx.rect(0, 0, REF_W, REF_H);
    ctx.clip();
    ctx.save();
    ctx.scale(k, (REF_H / TH));
    const labels = this.labelsFor(game);
    try {
      this.skin!.draw(ctx, {
      game, course, now, wall, info,
      adv: (t, b, n) => scrollAheadV(this.scrollMode, t, n.bpm, n.scroll, b, now, this.beatNow) * this.speed,
      advY: (t, b, n) => (n.scrollY ? scrollBaseV(this.scrollMode, t, n.bpm, b, now, this.beatNow) * n.scrollY * this.speed : 0),
      jpos: jposAt(course.jpos, now),
      speed: this.speed,
      labels: (n) => (labels[n.sec === undefined ? game.branch : (n.br ?? 0)]?.get(n) ?? labels[0].get(n)),
      fx: { bursts: this.bursts, flyers: this.flyers, flashes: this.flashes, judgeFx: this.judgeFx, rollFx: this.rollFx, rainbow: this.rainbow, comboPop: this.comboPop, gogoStart: this.gogoStartWall },
      name: this.plate.name,
      title: this.plate.title,
      profile: this.plate.profile,
      laneOnly,
      preview: this.preview,
      bgMode: this.videoMode,
      bgBright: this.bgBright,
      end: this.endFx,
      branch: this.skinBranch(game, now),
      best: this.prevBest,
      doron: this.doron,
      mods: this.mods,
      counts: this.opponents.length ? [game.stats.good, game.stats.ok, game.stats.bad, game.stats.rolls] : null,
      hud: this.opponents.length || this.spectate ? null : this.hudOn,
    });
      if (!laneOnly && this.opponents.length) this.drawSkinOpps(game, course, now, wall, info);
    } catch (e) {
      // スキンの絵で失敗しても、遊ぶのは止めない（次のコマでまた描く）
      console.error(e);
    }
    ctx.restore();
    if (!laneOnly) this.drawLyric(this.vis, course, now);
    // 終わりの演出はアトリエが自分で描く（失敗も）
    if (!this.endFx) this.drawEnd(this.vis, wall);
    ctx.restore();
    if (this.touch && !laneOnly) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.drawPad(wall);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** オンライン対戦の相手の段に描く、判定を反映した音符の状態（相手ごと） */
  private oppGame: Game | null = null;
  private skinOpps = new WeakMap<Opponent, { src: Game; game: Game; states: Game['states'] }>();
  /**
   * オンライン対戦: 相手の段をアトリエの形（自分の段を縮めたもの）で、自分の段の下に並べる。
   * 2 人以上なら 1 列に 2 人ずつ、パネルは細いもの。音符の大きさも間隔も同じ割合で縮める（自分と同じ速さに見える）
   */
  private drawSkinOpps(game: Game, course: Course, now: number, wall: number, info: PlayInfo) {
    const sk = this.skin!;
    const opps = this.opponents;
    this.oppGame = game;
    for (const o of opps) {
      const tn = now - this.oppDelay(o, now);
      this.applyOpp(o, tn, wall);
      // 叩いた入力: その時刻になったら、レーンと太鼓を光らせる
      const P = (o.pfx ??= { bursts: [], flashes: [], judgeFx: null });
      for (const tp of (o.taps ?? []) as { t: number; k: number; f?: 1 }[]) {
        if (tp.f || tp.t > tn) continue;
        tp.f = 1;
        P.flashes.push({ t: wall, kind: tp.k < 2 ? 'don' : 'ka', side: tp.k & 1 ? 'R' : 'L' });
        if (P.flashes.length > 8) P.flashes.shift();
      }
    }
    const rowH = 174;
    const gap = 6;
    const top0 = 364;
    // 枠: 人数によらず 1 列に 2 人ずつ・4 段（8 人のときと同じ）。右下は順位表、人のいない枠はダミーのレーン
    const rows = Math.max(4, Math.ceil((opps.length + 1) / 2));
    const colW = 640;
    const k = Math.min(1, (720 - top0) / (rows * (rowH + gap)), (colW - 4) / 1285);
    const clipW = colW - 4;
    for (let i = 0; i < opps.length; i++) {
      const o = opps[i];
      const tn = now - (o.delay ?? 0);
      const L = o.lane ?? { game, course };
      let P = this.skinOpps.get(o);
      if (!P || P.src !== L.game) {
        const states = L.game.states.map((st) => ({ ...st }));
        const pg = Object.create(L.game) as Game;
        Object.defineProperty(pg, 'states', { value: states });
        P = { src: L.game, game: pg, states };
        this.skinOpps.set(o, P);
      }
      for (let j = 0; j < P.states.length; j++) {
        const m = o.marks[j] ?? 0;
        const ps = P.states[j];
        ps.done = m > 0;
        ps.missed = m === 3;
        ps.count = 0;
      }
      const bn = L.course.beatPoints?.length ? beatAt(L.course.beatPoints, tn) : null;
      const sm = bn !== null ? L.course.scrollMode : undefined;
      const labels = this.labelsFor(L.game);
      const oc = o.course ?? info.course;
      const title = o.status === 'fin' ? '終了' : o.status === 'quit' ? 'やめた' : o.status === 'lost' ? '通信が切れた' : o.tag ?? 'オンライン対戦';
      const fx = o.fx ? { j: o.fx.j, t: o.fx.t, big: isBig(L.game.states[o.fx.i]?.note.type ?? 'don') } : null;
      sk.drawOpp(
        this.ctx,
        {
          game: P.game,
          course: L.course,
          now: tn,
          wall,
          info: { ...info, course: oc, level: oc === info.course ? info.level : -1 },
          adv: (t, b, n) => scrollAheadV(sm, t, n.bpm, n.scroll, b, tn, bn) * this.speed,
          advY: (t, b, n) => (n.scrollY ? scrollBaseV(sm, t, n.bpm, b, tn, bn) * n.scrollY * this.speed : 0),
          jpos: jposAt(L.course.jpos, tn),
          labels: (n) => labels[n.sec === undefined ? L.game.branch : (n.br ?? 0)]?.get(n) ?? labels[0].get(n),
          fx: { bursts: o.pfx?.bursts ?? [], flyers: [], flashes: o.pfx?.flashes ?? [], judgeFx: o.pfx?.judgeFx ?? null, rollFx: null, rainbow: null, comboPop: -1e9, gogoStart: -1e9 },
          name: o.name,
          title,
          pno: this.spectate ? i + 1 : i + 2,
          counts: [o.good, o.ok, o.bad, this.oppRolls(o, L.game, tn)],
          mods: null,
          branch: null,
        },
        { score: o.score, combo: o.combo, fx },
        (i % 2) * colW,
        top0 + Math.floor(i / 2) * (rowH + gap) * k,
        k,
        clipW,
      );
    }
    // ダミーのレーンと、右下の順位表
    const dF = { game, course, now, wall, info, adv: () => 0, advY: () => 0, jpos: 0, labels: () => undefined, fx: { bursts: [], flyers: [], flashes: [], judgeFx: null, rollFx: null, rainbow: null, comboPop: -1e9, gogoStart: -1e9 }, mods: null, branch: null } as unknown as Parameters<AtelierSkin['drawDummy']>[1];
    const sy = (r: number) => top0 + r * (rowH + gap) * k;
    for (let i = opps.length; i < rows * 2 - 1; i++) sk.drawDummy(this.ctx, dF, (i % 2) * colW, sy(Math.floor(i / 2)), k, clipW);
    const rx = colW + 2, ry = sy(rows - 1), rw = colW - 6, rh = rowH * k;
    {
      const st = game.stats;
      const list = [
        { pno: this.spectate ? 0 : 1, name: this.plate.name, score: st.score, counts: [st.good, st.ok, st.bad], me: true },
        ...opps.map((o, i) => ({ pno: this.spectate ? i + 1 : i + 2, name: o.name, score: o.score, counts: [o.good, o.ok, o.bad], me: false })),
      ].filter((r) => r.pno > 0);
      sk.drawRank(this.ctx, list, rx, ry, rw, rh);
    }
  }

  /** オンライン対戦: 相手の連打の数（連打の音符の間に叩いた数。曲の時刻 tn まで） */
  private oppRollMemo = new WeakMap<Opponent, { src: Game; spans: [number, number][]; n: number }>();
  private oppRolls(o: Opponent, src: Game, tn: number) {
    let m = this.oppRollMemo.get(o);
    if (!m || m.src !== src) {
      const spans = src.states.filter((s) => s.note.type === 'roll' || s.note.type === 'bigRoll').map((s) => [s.note.time, s.note.endTime ?? s.note.time] as [number, number]);
      m = { src, spans, n: 0 };
      this.oppRollMemo.set(o, m);
    }
    // 入力は古いものから捨てられるので、数えたものに印を付ける
    for (const tp of (o.taps ?? []) as { t: number; r?: 1 }[]) {
      if (tp.r || tp.t > tn) continue;
      tp.r = 1;
      if (m.spans.some(([a, b]) => tp.t >= a && tp.t <= b)) m.n++;
    }
    return m.n;
  }

  /** 歌詞（#LYRIC）: 画面の下に、白い文字・水色の縁で。次の #LYRIC まで出し続け、空なら消す */
  private drawLyric(V: Rect, course: Course, now: number) {
    const text = lyricAt(course.lyrics, now);
    if (!text) return;
    const ctx = this.ctx;
    const font = `900 60px ${FONT}`;
    ctx.font = font;
    const w = ctx.measureText(text).width + 24;
    const room = V.x1 - V.x0 - 48;
    const k = w > room ? room / w : 1;
    const y = V.y1 - 56;
    ctx.save();
    ctx.translate((V.x0 + V.x1) / 2, y);
    ctx.scale(k, k);
    // 水色の縁の外側に、黒の細い縁
    drawCachedText(ctx, text, 0, 0, font, '#0b0d12', '#0b0d12', 17);
    drawCachedText(ctx, text, 0, 0, font, '#fff', '#4d9fbe', 11);
    ctx.restore();
  }

  private drawTop(V: Rect, gogo: boolean, wall: number) {
    const ctx = this.ctx;
    if (!this.bg) {
      ctx.fillStyle = this.topPattern ?? '#e43b55';
      ctx.fillRect(V.x0, V.y0, V.x1 - V.x0, LANE_TOP - V.y0);
    }
    if (gogo && !this.movie) {
      ctx.fillStyle = `rgba(120,200,235,${0.14 + 0.07 * Math.sin(wall / 120)})`;
      // レーンの黒い枠（背景の canvas に描いてある）には重ねない
      ctx.fillRect(V.x0, V.y0, V.x1 - V.x0, LANE_TOP - 8 - V.y0);
      ctx.fillRect(V.x0, LANE_TOP - 8, LANE_X - 6 - V.x0, 8);
    }
  }

  /** opp を渡すと、オンライン対戦の相手のレーンとして描く（相手が叩いた音符を消す・叩いた光は出さない） */
  private drawLane(V: Rect, game: Game, bars: Course['bars'], now: number, gogo: boolean, wall: number, opp?: Opponent, lv?: { notes: VisibleIndex; bars: VisibleIndex } | null) {
    const ctx = this.ctx;
    const right = V.x1;

    // 枠・レーン本体（平らな濃い灰色）・音符文字の帯は背景の canvas に描いてある（paintLaneBase）。
    // ゴーゴータイムだけ、レーンを赤紫に塗り直す
    // 後ろに動画・画像があるとき: レーン本体（ゴーゴーの色も）はここで薄く塗る
    const see = this.laneSeeThrough;
    if (see && !gogo) {
      ctx.save();
      ctx.globalAlpha *= LANE_SEE_ALPHA;
      ctx.fillStyle = '#1b2025';
      const gt = opp ? LANE_TOP : this.laneTop;
      ctx.fillRect(LANE_X, gt, right - LANE_X, LANE_BOTTOM - gt);
      ctx.restore();
    }
    if (gogo) {
      // 参考動画: 左（判定枠側）は暗い赤茶、右へ行くほど赤紫（グラデーションは一度だけ作って使い回す）
      const cached = this.gogoGrads.get(right);
      if (cached) {
        this.gogoGrad = cached;
        this.gogoGradRight = right;
      } else if (!this.gogoGrad || this.gogoGradRight !== right) {
        const g = ctx.createLinearGradient(LANE_X, 0, right, 0);
        g.addColorStop(0, '#48222a');
        g.addColorStop(0.3, '#5a2126');
        g.addColorStop(0.55, '#6d2b3a');
        g.addColorStop(0.8, '#7b3654');
        g.addColorStop(1, '#6a3550');
        this.gogoGrad = g;
        this.gogoGradRight = right;
        if (this.gogoGrads.size > 6) this.gogoGrads.clear();
        this.gogoGrads.set(right, g);
      }
      ctx.fillStyle = this.gogoGrad;
      const gt = opp ? LANE_TOP : this.laneTop;
      if (see) { ctx.save(); ctx.globalAlpha *= LANE_SEE_ALPHA; }
      ctx.fillRect(LANE_X, gt, right - LANE_X, LANE_BOTTOM - gt);
      if (see) ctx.restore();
    }

    // 譜面分岐: 玄人は青、達人は紫にレーンを染める
    if (!opp) {
      const top = this.laneTop;
      const bot = LANE_BOTTOM;
      const tint = (b: number, y1 = top, y2 = bot) => {
        const c = BRANCH_TINT[b];
        if (!c || y2 <= y1) return;
        ctx.fillStyle = c;
        ctx.fillRect(LANE_X, y1, right - LANE_X, y2 - y1);
      };
      // 区間の始まりの小節線が判定枠に来たら、上から下へ塗り替える
      let fx = this.branchFx;
      // 終わったとき・大きく巻き戻したときは片づける
      if (fx && (now - fx.at > BRANCH_WIPE / 1000 || game.branch !== fx.to)) fx = this.branchFx = null;
      let p = 1;
      if (fx) p = Math.max(0, Math.min(1, ((now - fx.at) * 1000) / BRANCH_WIPE));
      const e = 1 - (1 - p) ** 2;
      const h = bot - top;
      if (!fx || p >= 1) tint(game.branch);
      else if (p <= 0) tint(fx.from);
      else {
        // 境目を 80px でぼかす
        const F = 40;
        const y = top - F + (h + F * 2) * e;
        tint(fx.to, top, Math.min(bot, y - F));
        tint(fx.from, Math.max(top, y + F), bot);
        const n = 10;
        for (let i = 0; i < n; i++) {
          const y1 = Math.max(top, y - F + (2 * F * i) / n);
          const y2 = Math.min(bot, y - F + (2 * F * (i + 1)) / n);
          if (y2 <= y1) continue;
          const k = (i + 0.5) / n;
          ctx.globalAlpha = 1 - k;
          tint(fx.to, y1, y2);
          ctx.globalAlpha = k;
          tint(fx.from, y1, y2);
        }
        ctx.globalAlpha = 1;
      }
      // 分岐のある譜面: レーンの右に今の分岐の名前
      if (this.hasBranch) {
        const tx = Math.min(right, V.x1) - 36;
        const ty = (top + bot) / 2 + 4;
        ctx.save();
        ctx.font = `900 76px ${FONT}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff';
        const moving = !!fx && p > 0 && p < 1;
        ctx.globalAlpha = 0.45 + (moving ? 0.4 * (1 - p) : 0);
        ctx.fillText(BRANCH_NAME[fx && p <= 0 ? fx.from : game.branch], tx, ty);
        ctx.restore();
      }
    }

    // 叩いたときにレーン全体が色づく（ドン＝赤茶、カッ＝青）
    for (const f of opp ? [] : this.flashes) {
      const a = 1 - (wall - f.t) / 170;
      if (a <= 0) continue;
      ctx.fillStyle = f.kind === 'don' ? `rgba(170,90,40,${0.2 * a})` : `rgba(40,140,170,${0.2 * a})`;
      ctx.fillRect(LANE_X, this.laneTop, right - LANE_X, LANE_BOTTOM - this.laneTop);
    }
    // 相手が叩いた入力（何もない所を叩いたものも）: その時刻になったら、自分と同じくレーンが色づき、判定枠が光る
    if (opp?.taps) {
      for (const f of opp.taps) {
        const ms = (now - Math.max(f.t, (f as { a?: number }).a ?? f.t)) * 1000;
        if (ms < 0 || ms > 170) continue;
        const a = 1 - ms / 170;
        const don = f.k < 2;
        ctx.fillStyle = don ? `rgba(170,90,40,${0.2 * a})` : `rgba(40,140,170,${0.2 * a})`;
        ctx.fillRect(LANE_X, LANE_TOP, right - LANE_X, LANE_BOTTOM - LANE_TOP);
      }
    }

    // 判定枠: 音符と同じ大きさの暗い円＋外側の細い輪。ゴーゴータイムは炎の玉になる
    if (gogo && !opp) this.drawFireball(wall);
    else {
      ctx.beginPath();
      ctx.arc(this.jx, JY, NR - 2, 0, Math.PI * 2);
      ctx.fillStyle = '#1d1d1d';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#6b6b6b';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(this.jx, JY, 73, 0, Math.PI * 2);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#5e5e5e';
      ctx.stroke();
    }
    if (!opp) this.drawJudgeGlow(wall);
    else if (opp.taps) {
      // 相手の叩いた所: 判定枠の輪が叩いた色に光る（面 = ドン、縁 = カッ）
      for (const f of opp.taps) {
        const ms = (now - Math.max(f.t, (f as { a?: number }).a ?? f.t)) * 1000;
        if (ms < 0 || ms > 160) continue;
        const a = 1 - ms / 160;
        ctx.beginPath();
        ctx.arc(this.jx, JY, f.k < 2 ? NR - 6 : 73, 0, Math.PI * 2);
        ctx.lineWidth = f.k < 2 ? 10 : 8;
        ctx.strokeStyle = f.k < 2 ? `rgba(255,90,40,${0.85 * a})` : `rgba(70,200,240,${0.9 * a})`;
        ctx.stroke();
      }
    }

    // 小節線（相手のレーンは、自分のレーンで求めた位置を使い回す）
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    if (opp) {
      for (const x of this.visBars) if (x <= right) ctx.fillRect(x - 1.5, LANE_TOP, 3, LANE_BOTTOM - LANE_TOP);
    } else {
      const share = false;
      if (share) this.visBars.length = 0;
      const far = share ? right * 1.5 : right;
      if (this.hasY) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(LANE_X, V.y0, right - LANE_X, V.y1 - V.y0);
        ctx.clip();
      }
      // 画面に入る小節線だけ（目次があるとき）
      const barIdx = lv ? lv.bars.at(now) : null;
      const nb = barIdx ? barIdx.length : bars.length;
      for (let j = 0; j < nb; j++) {
        const b = bars[barIdx ? barIdx[j] : j];
        const x = this.xOf(b.time, b.beat, b, now);
        if (x < LANE_X || x > far) continue;
        if (share) this.visBars.push(x);
        const dy = this.yOf(b.time, b.beat, b, now);
        const lt = this.laneTop;
        if (x <= right && LANE_BOTTOM + dy > V.y0 && lt + dy < V.y1) {
          // 譜面分岐の始まりの小節線は黄色
          if (b.branch) ctx.fillStyle = '#ffd400';
          ctx.fillRect(x - 1.5, lt + dy, 3, LANE_BOTTOM - lt);
          if (b.branch) ctx.fillStyle = 'rgba(255,255,255,0.75)';
        }
      }
      if (this.hasY) ctx.restore();
    }


    // ノーツ
    const labels = this.labelsFor(game);
    ctx.save();
    ctx.beginPath();
    if (this.hasY && !opp) ctx.rect(LANE_X, V.y0, right - LANE_X + 200, V.y1 - V.y0);
    else ctx.rect(LANE_X, LANE_TOP - 80, right - LANE_X + 200, TEXT_BOTTOM - LANE_TOP + 80);
    ctx.clip();
    ctx.font = `800 31px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const states = game.states;
    // オンライン対戦: 画面に入る音符の位置を一度だけ求めて、相手のレーンでも使う（相手の数だけ計算し直さない）
    const share = false;
    const vis = this.visNotes;
    if (share) vis.length = 0;
    // 自分は後ろの音符から描く（手前の音符が上になる）。相手は、自分が入れた順（同じく後ろから）に描く
    // 自分のレーンで目次があるときは、画面に入る音符だけ（同じく index の大きい順）
    const noteIdx = !opp && lv ? lv.notes.at(now) : null;
    const count = opp ? vis.length / 3 : noteIdx ? noteIdx.length : states.length;
    for (let k = count - 1; k >= 0; k--) {
      const q = opp ? count - 1 - k : 0;
      const i = opp ? vis[q * 3] : noteIdx ? noteIdx[k] : k;
      const s = states[i];
      const n = s.note;
      // 譜面分岐で通らない音符（まだ決まっていない区間は、今の分岐の音符だけ）
      if (s.skip || (n.sec !== undefined && !game.active(n))) continue;
      let x: number;
      let endX: number;
      let dy = 0;
      let endDy = 0;
      if (opp) {
        const m = opp.marks[i];
        const long = n.type === 'roll' || n.type === 'bigRoll' || n.type === 'balloon';
        if ((m === 1 || m === 2) && !long) continue;
        // 判定枠を過ぎて、まだ判定が届いていない音符は消しておく（届くまでの遅れの間、枠を通り過ぎて見えないように）
        if (!m && !long && opp.queue && now >= n.time && now - n.time < (opp.hold ?? 0.4)) continue;
        x = vis[q * 3 + 1];
        endX = vis[q * 3 + 2];
        if (x > right + 120) continue;
      } else {
        const hidden = s.done && !s.missed && n.type !== 'roll' && n.type !== 'bigRoll';
        if (hidden && !share) continue;
        x = this.xOf(n.time, n.beat, n, now);
        endX = n.endTime !== undefined ? this.xOf(n.endTime, n.endBeat, n, now) : x;
        if (n.scrollY) {
          dy = this.yOf(n.time, n.beat, n, now);
          endDy = n.endTime !== undefined ? this.yOf(n.endTime, n.endBeat, n, now) : dy;
          if (Math.min(dy, endDy) > V.y1 - JY + 200 || Math.max(dy, endDy) < V.y0 - JY - 200) continue;
        }
        // 相手のレーンは縮めると右に長くなるので、少し先まで入れておく
        if (Math.max(x, endX) < LANE_X - 120 || Math.min(x, endX) > (share ? right * 1.5 : right) + 120) continue;
        if (share) vis.push(i, x, endX);
        if (hidden || x > right + 120) continue;
      }
      const r = isBig(n.type) ? NR * BIG_SCALE : NR;
      const ghost = this.doron && !opp;

      if (ghost) {
        if (n.type === 'balloon' && (s.done && s.count >= (n.hits ?? 5) || now > (n.endTime ?? n.time))) continue;
      } else if (n.type === 'balloon') {
        if (s.done && s.count >= (n.hits ?? 5)) continue; // 割れた
        const active = now >= n.time && now <= (n.endTime ?? n.time);
        // 叩いている間は、レーンの音符の代わりにふくらむ風船を出す
        if (active && !opp && this.rollFx?.balloon) continue;
        if (active) { x = this.jx; dy = 0; }
        if (now > (n.endTime ?? n.time)) continue;
        drawBalloon(ctx, x, JY + dy, r, null);
      } else if ((n.type === 'roll' || n.type === 'bigRoll') && (dy || endDy)) {
        // 縦にも流れる連打: 頭から終わりの向きに傾けて描く
        const ang = Math.atan2(endDy - dy, endX - x);
        const len = Math.hypot(endX - x, endDy - dy);
        ctx.save();
        ctx.translate(x, JY + dy);
        ctx.rotate(ang);
        drawAny(ctx, n.type, 0, 0, r, len);
        ctx.restore();
      } else if (n.type === 'roll' || n.type === 'bigRoll') {
        drawAny(ctx, n.type, x, JY, r, endX);
      }
      if ((n.type === 'roll' || n.type === 'bigRoll') && !(dy || endDy)) {
        // 音符の下: 「連打━━━━っ!!」
        const ly = (LANE_BOTTOM + TEXT_BOTTOM) / 2 + 3;
        const lx1 = Math.max(x + 44, LANE_X + 10);
        const lx2 = endX - 40;
        if (lx2 > lx1) {
          ctx.fillStyle = '#2a2a2a';
          ctx.fillRect(lx1, ly - 5, lx2 - lx1, 10);
          ctx.fillStyle = '#fff';
          ctx.fillRect(lx1, ly - 2, lx2 - lx1, 4);
        }
        if (endX > LANE_X) drawCachedText(ctx, 'っ!!', endX, ly, `900 32px ${FONT}`, '#fff', '#2a2a2a', 7);
      } else if (!ghost && n.type !== 'balloon') {
        drawNoteHead(ctx, x, JY + dy, r, n.type);
      }

      const label = labels[n.sec === undefined ? (opp ? 0 : game.branch) : (n.br ?? 0)]?.get(n) ?? labels[0].get(n);
      if (label && x > LANE_X - 40) {
        drawCachedText(ctx, label, x, (LANE_BOTTOM + TEXT_BOTTOM) / 2 + 3 + dy, `900 32px ${FONT}`, '#fff', '#2a2a2a', 7);
      }
    }
    ctx.restore();
  }

  /**
   * オンライン対戦の相手（自分の段の下に、自分の段と同じ描き方で並べる）。
   * 左のパネル（2P・3P・4P の色）・レーン・判定の演出まで自分と同じ。2 人までは同じ大きさ、3 人のときは段ごと縮める
   */
  /**
   * 相手のレーンを何秒遅らせて描くか（今は遅らせない: 0）。
   * 新しく届いた判定・入力の遅れ（今の時刻 − その時刻）を記録し、遅れの大きい方（9 割が入る値）から、
   * 判定枠を過ぎた音符を判定が届くまで消しておく長さ（hold）を決める
   */
  private oppDelay(o: Opponent, now: number) {
    const lags = (o.lags ??= []);
    const seen = (t: number | undefined) => {
      if (t === undefined || !Number.isFinite(t)) return;
      lags.push(Math.max(0, now - t));
      if (lags.length > 40) lags.shift();
    };
    for (const q of o.queue ?? []) if (!(q as { s?: 1 }).s) { (q as { s?: 1 }).s = 1; seen(q.t); }
    // 叩いた入力は、届いた時刻から光らせる（届くまでに消えてしまわないように）
    for (const tp of o.taps ?? []) if (!(tp as { s?: 1 }).s) { (tp as { s?: 1; a?: number }).s = 1; (tp as { a?: number }).a = now; seen(tp.t); }
    if (lags.length >= 5) {
      const p90 = [...lags].sort((a, b) => a - b)[Math.floor(lags.length * 0.9)];
      const want = Math.min(1.5, Math.max(0.4, p90 + 0.1));
      // 急に変えると音符が出たり消えたりするので、少しずつ動かす
      o.hold = o.hold === undefined ? want : o.hold + (want - o.hold) * 0.05;
    }
    // 自分のレーンと相手のレーンの音符がずれないよう、相手のレーンも同じ時刻で描く（遅らせない）
    o.delay = 0;
    return 0;
  }

  /** その時刻（相手のレーンの時刻）までに届いている判定を当てる（音符を消す・数える・光らせる） */
  private applyOpp(o: Opponent, tn: number, wall: number) {
    const q = o.queue;
    if (!q?.length) return;
    let keep = 0;
    for (let n = 0; n < q.length; n++) {
      const e = q[n];
      if (e.t !== undefined && e.t > tn) {
        q[keep++] = e;
        continue;
      }
      if (e.i < 0 || e.i >= o.marks.length || e.j < 0 || e.j > 2) continue;
      if (!o.marks[e.i]) {
        if (e.j === 0) o.good++;
        else if (e.j === 1) o.ok++;
        else o.bad++;
      }
      o.marks[e.i] = e.j + 1;
      // 光・文字は、その判定の時刻から数える（まとめて届いても順に出る）
      o.fx = { j: e.j + 1, t: wall, i: e.i };
      if (this.skinOn) {
        const P = (o.pfx ??= { bursts: [], flashes: [], judgeFx: null });
        const judge = (['good', 'ok', 'bad'] as const)[e.j];
        const L = o.lane?.game ?? this.oppGame;
        const big = isBig(L?.states[e.i]?.note.type ?? 'don');
        if (e.j < 2) {
          P.bursts.push({ t: wall, judge, big });
          if (P.bursts.length > 6) P.bursts.shift();
          P.judgeFx = { judge, t: wall };
        } else if (e.t !== undefined && (o.taps ?? []).some((tp) => Math.abs(tp.t - e.t!) < 0.03)) {
          // 不可は、叩いて不可だったときだけ字を出す（見逃しは出さない。自分のレーンと同じ）
          P.judgeFx = { judge, t: wall };
        }
      }
    }
    q.length = keep;
  }

  private drawOpponents(V: Rect, game: Game, course: Course, now: number, wall: number) {
    const ctx = this.ctx;
    const opps = this.opponents;
    for (const o of opps) {
      const tn = now - this.oppDelay(o, now);
      this.applyOpp(o, tn, wall);
    }
    this.updateHud();
    for (let n = 0; n < opps.length; n++) {
      const o = opps[n];
      const tn = now - (o.delay ?? 0);
      const { top, k, rowH } = this.rowGeom(n);
      ctx.save();
      // 段の中は自分の段と同じ座標で描く（上下にずらし、小さいときは左上を中心に縮める）
      ctx.translate(0, top);
      ctx.scale(k, k);
      ctx.translate(0, -(LANE_TOP - 6));
      const right = V.x1 / k;
      ctx.save();
      ctx.beginPath();
      ctx.rect(LANE_X - 6, LANE_TOP - 8, right - LANE_X + 6, rowH);
      ctx.clip();
      // レーンの動かない部分は背景に、パネルは HUD に描いてある
      // 相手の難易度の譜面（同じ難易度なら自分の譜面）を、遅らせた時刻で描く（音符・小節線・流れ方・判定枠の位置）
      const L = o.lane ?? { game, course, vis: (o as { _vis?: number[] })._vis ??= [], bars: (o as { _bars?: number[] })._bars ??= [] };
      const keep = { vn: this.visNotes, vb: this.visBars, bn: this.beatNow, sm: this.scrollMode, jx: this.jx };
      this.visNotes = L.vis;
      this.visBars = L.bars;
      this.beatNow = L.course.beatPoints?.length ? beatAt(L.course.beatPoints, tn) : null;
      this.scrollMode = this.beatNow !== null ? L.course.scrollMode : undefined;
      this.jx = JX + jposAt(L.course.jpos, tn) * JPOS_SCALE;
      this.computeVis(L.game, L.course.bars, tn, right);
      const lgogo = L.course.gogo.some(([a, b]) => tn >= a && tn < b);
      this.drawLane({ ...V, x1: right }, L.game, L.course.bars, tn, lgogo, wall, o);
      this.drawOppBurst(o, L.game, wall);
      ctx.restore();
      this.drawOppJudgeText(o, wall);
      this.visNotes = keep.vn;
      this.visBars = keep.vb;
      this.beatNow = keep.bn;
      this.scrollMode = keep.sm;
      this.jx = keep.jx;
      ctx.restore();
    }
  }

  /**
   * 変わったときだけ描き直す絵（今の座標系の x, y, w, h の範囲）。key が同じ間は、前に描いた絵を貼るだけ
   */
  private layers = new Map<string, { key: string; c: HTMLCanvasElement; sc: number }>();
  private drawLayer(id: string, key: string, x: number, y: number, w: number, h: number, paint: () => void) {
    const ctx = this.ctx;
    const m = ctx.getTransform();
    const sc = Math.hypot(m.a, m.b) || 1;
    const full = `${key}|${sc.toFixed(3)}`;
    let L = this.layers.get(id);
    if (!L || L.key !== full) {
      const c = L?.c ?? document.createElement('canvas');
      const cw = Math.ceil(w * sc) + 2;
      const ch = Math.ceil(h * sc) + 2;
      if (c.width !== cw || c.height !== ch) {
        c.width = cw;
        c.height = ch;
      }
      const g = c.getContext('2d')!;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, cw, ch);
      g.setTransform(sc, 0, 0, sc, -x * sc, -y * sc);
      const prev = this.ctx;
      this.ctx = g;
      try {
        paint();
      } finally {
        this.ctx = prev;
      }
      L = { key: full, c, sc };
      this.layers.set(id, L);
      if (this.layers.size > 12) this.layers.delete(this.layers.keys().next().value!);
    }
    ctx.drawImage(L.c, x, y, L.c.width / L.sc, L.c.height / L.sc);
  }

  /** 判定枠の光（相手用。一度だけ描いて、濃さを変えて貼る） */
  private glowSprites: Partial<Record<Judge, HTMLCanvasElement>> = {};
  private glowSprite(judge: Judge) {
    let c = this.glowSprites[judge];
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const rg = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    if (judge === 'good') {
      rg.addColorStop(0, 'rgb(255,246,150)');
      rg.addColorStop(0.75, 'rgb(250,214,40)');
      rg.addColorStop(1, 'rgb(214,160,10)');
    } else {
      rg.addColorStop(0, 'rgb(255,255,255)');
      rg.addColorStop(1, 'rgb(200,215,230)');
    }
    g.fillStyle = rg;
    g.beginPath();
    g.arc(64, 64, 64, 0, Math.PI * 2);
    g.fill();
    this.glowSprites[judge] = c;
    return c;
  }

  /** プレイヤーの色（パネルの上と下、名札の札）: 1P 赤・2P 青・3P 黄・4P 緑。自分のパネルはアプリの青のまま */
  private static readonly PLAYER_COLOR: Record<number, [string, string, string]> = {
    1: ['#3388b8', '#1d5378', '#e8352b'],
    2: ['#3388b8', '#1d5378', '#2f7fd8'],
    3: ['#d9a520', '#a87a10', '#f0b81c'],
    4: ['#34b26f', '#1f8a52', '#22a35e'],
  };

  /** 相手の左のパネル（自分のパネルと同じ形。色だけ違う） */
  private paintOppPanel(o: Opponent, no: number, wall: number) {
    const ctx = this.ctx;
    const [c1, c2, badge] = Renderer.PLAYER_COLOR[no] ?? Renderer.PLAYER_COLOR[2];
    paintPanelBg(ctx, 0, LANE_X, c1, c2, shade(c2, -0.4));
    // スコア欄と点数
    ctx.fillStyle = 'rgba(0,0,30,0.45)';
    ctx.fillRect(0, LANE_TOP - 6, 316, 62);
    ctx.font = `900 50px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    outlinedText(ctx, String(o.score), 282, LANE_TOP + 28, '#fff', '#111', 9);
    // 魂ゲージ（スコア欄の右の細い帯）
    const gx = 326;
    const gw = LANE_X - 18 - gx;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    roundRect(ctx, gx, LANE_TOP + 14, gw, 20, 10);
    ctx.fill();
    const v = Math.max(0, Math.min(1, o.gauge / 100));
    const CLEAR_LINE = o.lane?.game.clearLine ?? clearLine(o.course);
    if (v > 0) {
      ctx.fillStyle = o.gauge >= CLEAR_LINE ? '#ffd23f' : '#ff5a3c';
      roundRect(ctx, gx + 3, LANE_TOP + 17, Math.max(14, (gw - 6) * v), 14, 7);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(gx + 3 + (gw - 6) * (CLEAR_LINE / 100), LANE_TOP + 12, 3, 24);
    // 良・可・不可
    this.paintCounts(o.good, o.ok, o.bad);
    // 難易度
    if (o.course) {
      const CN: Record<string, [string, string]> = { Easy: ['かんたん', '#e8603c'], Normal: ['ふつう', '#8cc63e'], Hard: ['むずかしい', '#1fa59a'], Oni: ['おに', '#c8337e'], Edit: ['うら', '#7b4bd0'] };
      const [label, col] = CN[o.course] ?? [o.course, '#3b4045'];
      ctx.fillStyle = col;
      roundRect(ctx, 14, LANE_TOP + 92, 138, 36, 8);
      ctx.fill();
      ctx.font = `900 22px ${FONT}`;
      ctx.textAlign = 'center';
      outlinedText(ctx, label, 83, LANE_TOP + 111, '#fff', '#2a1208', 5);
    }
    // コンボ太鼓
    this.paintComboDrum(o.combo, 1);
    // 名札（色のタブ・状態の帯・名前の欄）
    const state = o.status === 'fin' ? '終了' : o.status === 'quit' ? 'やめた' : o.status === 'lost' ? '通信が切れた' : o.tag ?? 'オンライン対戦';
    this.drawNameplate(`${no}P`, badge, state, o.name);
    void wall;
  }

  /** 良・可・不可の数（パネルの難易度の右） */
  private paintCounts(good: number, ok: number, bad: number) {
    const ctx = this.ctx;
    const rows: [string, number, string][] = [['良', good, '#ffd23a'], ['可', ok, '#ffffff'], ['不可', bad, '#9db4ff']];
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 3; i++) {
      const [label, v, color] = rows[i];
      const y = LANE_TOP + 80 + i * 31;
      ctx.font = `900 23px ${FONT}`;
      ctx.textAlign = 'left';
      outlinedText(ctx, label, 168, y, color, '#2a1208', 6);
      ctx.font = `900 27px ${FONT}`;
      ctx.textAlign = 'right';
      outlinedText(ctx, String(v), 318, y, '#fff', '#2a1208', 6);
    }
    ctx.textAlign = 'center';
  }

  /** コンボ太鼓（相手用。スプライトを使わずに描く） */
  private paintComboDrum(combo: number, scale: number) {
    const ctx = this.ctx;
    const { x, y, r } = DRUM;
    ctx.fillStyle = '#1d2b4a';
    ctx.beginPath();
    ctx.ellipse(x, y + 26, r, r * 0.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#34507f';
    ctx.beginPath();
    ctx.ellipse(x, y + 18, r * 0.98, r * 0.88, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#16203a';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, r * 0.93, 0, Math.PI * 2);
    ctx.fillStyle = '#f3e3c6';
    ctx.fill();
    this.paintComboNumber(combo, scale);
  }

  /** 相手の判定の光と、判定枠から広がる輪（自分と同じ演出） */
  private drawOppBurst(o: Opponent, game: Game, wall: number) {
    const fx = o.fx;
    if (!fx || fx.j === 3) return;
    const ms = wall - fx.t;
    if (ms < 0 || ms > 480) return;
    const ctx = this.ctx;
    const judge: Judge = fx.j === 1 ? 'good' : 'ok';
    // 判定枠の光
    const a = 0.85 * (ms < 100 ? 1 : ms < 240 ? 1 - ((ms - 100) / 140) * 0.6 : 0.4 * (1 - (ms - 240) / 240));
    const r = NR - 4;
    ctx.globalAlpha = a;
    ctx.drawImage(this.glowSprite(judge), this.jx - r, JY - r, r * 2, r * 2);
    // 広がる輪
    if (ms <= 200) {
      const big = isBig(game.states[fx.i]?.note.type ?? 'don');
      const kk = 0.92 + 0.12 * ease(Math.min(1, ms / 80));
      const half = (big ? 230 : 130) * kk;
      ctx.globalAlpha = 0.8 * (ms < 90 ? 1 : 1 - (ms - 90) / 110);
      ctx.drawImage(this.burstSprite(judge, big), this.jx - half, JY - half, half * 2, half * 2);
    }
    ctx.globalAlpha = 1;
  }

  /** 相手の「良」「可」「不可」（自分と同じく、レーンの上に出る。文字の絵は使い回す） */
  private drawOppJudgeText(o: Opponent, wall: number) {
    const fx = o.fx;
    if (!fx) return;
    const age = wall - fx.t;
    if (age > 400) return;
    const ctx = this.ctx;
    const judge: Judge = fx.j === 1 ? 'good' : fx.j === 2 ? 'ok' : 'bad';
    const rise = ease(Math.min(1, age / 60));
    const y = LANE_TOP - 6 - 30 * rise;
    ctx.globalAlpha = age < 300 ? 1 : 1 - (age - 300) / 100;
    drawCachedText(ctx, JUDGE_TEXT[judge], this.jx, y, `900 ${judge === 'bad' ? 56 : 68}px ${FONT}`, judge === 'good' ? '#ffc21a' : judge === 'ok' ? '#ffffff' : '#7f9cff', '#3a1300', 10);
    ctx.globalAlpha = 1;
  }


  /** 音符の下の文字（ドン / ド / コ / カッ / カ / 連打 / ふうせん） */
  private labelsFor(game: Game): Map<Note, string>[] {
    const cached = this.labels.get(game);
    if (cached) return cached;
    const all = game.states.map((s) => s.note);
    // 譜面分岐があるときは、分岐ごとに並べて決める（前後の音符で「ド」「コ」が変わるため）
    const maps = (all.some((n) => n.sec !== undefined) ? [0, 1, 2] : [0]).map((k) => this.labelsOf(all.filter((n) => n.sec === undefined || (n.br ?? 0) === k)));
    this.labels.set(game, maps);
    return maps;
  }

  private labelsOf(notes: Note[]): Map<Note, string> {
    const map = new Map<Note, string>();
    let prevShort = false;
    let prevLabel = '';
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const beat = 60 / n.bpm;
      if (n.type === 'roll' || n.type === 'bigRoll') { map.set(n, '連打'); prevShort = false; continue; }
      if (n.type === 'balloon') { map.set(n, 'ふうせん'); prevShort = false; continue; }
      const next = notes[i + 1];
      const gap = next ? next.time - n.time : Infinity;
      const short = gap < beat / 2 - 1e-3;
      const isDon = n.type === 'don' || n.type === 'bigDon';
      let label: string;
      if (isDon) {
        if (!short) label = 'ドン';
        else if (prevShort && prevLabel === 'ド' && gap <= beat / 4 + 1e-3) label = 'コ';
        else label = 'ド';
      } else {
        label = short ? 'カ' : 'カッ';
      }
      map.set(n, label);
      prevShort = short;
      prevLabel = label;
    }
    return map;
  }

  /**
   * 判定したときの光（参考動画: 判定枠が黄色く光り、周りに細い光の筋と点の輪が広がる）。
   * 筋と点の輪は前もって一度だけ描いておき、毎フレームは拡大して貼るだけ。良＝金、可＝白
   */
  private burstSprites: Record<string, HTMLCanvasElement> = {};

  private burstSprite(judge: Judge, big = false): HTMLCanvasElement {
    const key = `${judge}${big ? ':big' : ''}`;
    const cached = this.burstSprites[key];
    if (cached) return cached;
    const R = big ? 230 : 130; // 基準座標での半径
    const px = Math.max(1, this.dpr * this.s * 1.6);
    const c = document.createElement('canvas');
    c.width = c.height = Math.ceil(R * 2 * px);
    const g = c.getContext('2d')!;
    g.scale(px, px);
    const good = judge === 'good';
    const ray1 = good ? '#ffe03a' : '#ffffff';
    const ray2 = good ? '#ff9a1a' : '#cfe6ff';
    // 光の筋（長短を交互に）
    g.lineCap = 'round';
    // 大音符は筋が長く、レーンの外まで伸びる
    const n = big ? 48 : 40;
    for (let i = 0; i < n; i++) {
      const ang = (Math.PI * 2 * i) / n;
      const long = i % 2 === 0;
      const r1 = 54;
      const r2 = big ? (long ? 150 : 118) : long ? 100 : 86;
      g.strokeStyle = long ? ray1 : ray2;
      g.lineWidth = long ? 4 : 3;
      g.beginPath();
      g.moveTo(R + Math.cos(ang) * r1, R + Math.sin(ang) * r1);
      g.lineTo(R + Math.cos(ang) * r2, R + Math.sin(ang) * r2);
      g.stroke();
    }
    // 外側の点の輪
    g.fillStyle = good ? '#ff8a12' : '#e8f2ff';
    for (let i = 0; i < 32; i++) {
      const ang = (Math.PI * 2 * (i + 0.5)) / 32;
      const rr = big ? 132 : 108;
      g.beginPath();
      g.arc(R + Math.cos(ang) * rr, R + Math.sin(ang) * rr, 4, 0, Math.PI * 2);
      g.fill();
    }
    this.burstSprites[key] = c;
    return c;
  }

  /** 判定枠の中の光（黄色い円）。叩いた直後は明るく、少しずつ暗くなって消える */
  private drawJudgeGlow(wall: number) {
    const ctx = this.ctx;
    const b = this.bursts[this.bursts.length - 1];
    if (!b) return;
    const ms = wall - b.t;
    if (ms < 0 || ms > 480) return;
    const a = 0.85 * (ms < 100 ? 1 : ms < 240 ? 1 - ((ms - 100) / 140) * 0.6 : 0.4 * (1 - (ms - 240) / 240));
    const r = NR - 4;
    // 光の円は一度だけ描いておき、濃さ（a）を変えて貼る
    this.drawSprite(`glow:${b.judge}`, this.jx - r - 2, JY - r - 2, r * 2 + 4, r * 2 + 4, () => {
      const c = this.ctx;
      const g = c.createRadialGradient(this.jx, JY, 4, this.jx, JY, r);
      if (b.judge === 'good') {
        g.addColorStop(0, 'rgb(255,246,150)');
        g.addColorStop(0.75, 'rgb(250,214,40)');
        g.addColorStop(1, 'rgb(214,160,10)');
      } else {
        g.addColorStop(0, 'rgb(255,255,255)');
        g.addColorStop(1, 'rgb(200,215,230)');
      }
      c.fillStyle = g;
      c.beginPath();
      c.arc(this.jx, JY, r, 0, Math.PI * 2);
      c.fill();
    }, a);
    void ctx;
  }

  private drawBursts(wall: number) {
    const ctx = this.ctx;
    for (const b of this.bursts) {
      const ms = wall - b.t;
      if (ms < 0 || ms > 200) continue;
      const k = 0.92 + 0.12 * ease(Math.min(1, ms / 80));
      const half = (b.big ? 230 : 130) * k;
      ctx.globalAlpha = 0.8 * (ms < 90 ? 1 : 1 - (ms - 90) / 110);
      ctx.drawImage(this.burstSprite(b.judge, b.big), this.jx - half, JY - half, half * 2, half * 2);
    }
    ctx.globalAlpha = 1;
    this.bursts = this.bursts.filter((b) => wall - b.t < 500);
  }

  private drawPanel(score: number, combo: number, info: { course: string; level: number }, wall: number) {
    const x0 = Math.min(0, this.vis.x0);
    // 動かない部分（パネル・スコア欄の帯・難易度・名札）
    this.drawSprite(`panel:${info.course}:${info.level}:${this.plate.title}:${this.plate.name}`, x0, LANE_TOP - 6, LANE_X - x0, TEXT_BOTTOM - LANE_TOP + 12, () => {
      const ctx = this.ctx;
      const x0 = Math.min(0, this.vis.x0);
      // パネルの背景（深い青と光の帯）
      paintPanelBg(ctx, x0, LANE_X - x0, '#2f80a6', '#1c5371', '#10304a');
      // スコア欄（左上の暗い帯）
      ctx.fillStyle = 'rgba(0,12,30,0.5)';
      ctx.fillRect(x0, LANE_TOP - 6, 316 - x0, 62);

      // 難易度（光沢のあるひし形にレベル、右に難易度名と星）
      const [label, col] = COURSE_LABEL[info.course] ?? [info.course, '#7b3fd1'];
      const cx = 74;
      const cy = 404;
      const r = 52;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#0f1820';
      roundRect(ctx, -r * 0.74, -r * 0.74, r * 1.48, r * 1.48, 8);
      ctx.fill();
      const dg = ctx.createLinearGradient(-r, -r, r, r);
      dg.addColorStop(0, shade(col, 0.35));
      dg.addColorStop(0.5, col);
      dg.addColorStop(1, shade(col, -0.4));
      ctx.fillStyle = dg;
      roundRect(ctx, -r * 0.66, -r * 0.66, r * 1.32, r * 1.32, 6);
      ctx.fill();
      // 上の光沢
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(-r * 0.66, -r * 0.66, r * 1.32, r * 0.4);
      ctx.restore();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `900 ${info.level >= 10 ? 38 : 44}px ${FONT}`;
      outlinedText(ctx, String(info.level), cx, cy + 3, '#fff', shade(col, -0.55), 6);
      ctx.textAlign = 'left';
      ctx.font = `900 24px ${FONT}`;
      outlinedText(ctx, label, cx + 58, cy - 12, '#fff', '#0f1820', 6);
      // 星はレベルの数だけ（11〜20 は 1〜10 の位置を赤い星に）
      const slots = starSlots(Math.max(1, info.level)).filter((k) => k !== 'off');
      ctx.font = `900 ${slots.length > 8 ? 16 : 18}px ${FONT}`;
      const sw = ctx.measureText('★').width;
      slots.forEach((k, i) => {
        ctx.fillStyle = k === 'red' ? STAR_RED : '#fff';
        ctx.fillText('★', cx + 58 + i * sw, cy + 20);
      });

      // 名札（1P・称号・名前）
      this.drawNameplate('1P', undefined, this.plate.title, this.plate.name);
    });
    const ctx = this.ctx;
    ctx.font = `900 50px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    outlinedText(ctx, String(score), 282, LANE_TOP + 28, '#fff', '#111', 9);
    this.drawScoreAdd(wall);

    // コンボ太鼓
    this.drawComboDrum(combo, wall);
  }

  /** 加算された点数（スコアの上にオレンジで出て、少し下がりながら消える） */
  private drawScoreAdd(wall: number) {
    const f = this.scoreFx;
    if (!f) return;
    const ms = wall - f.t;
    if (ms > 700) return;
    const ctx = this.ctx;
    const pop = ms < 60 ? 1.15 - 0.15 * (ms / 60) : 1;
    const fall = ms > 450 ? ((ms - 450) / 250) * 26 : 0;
    ctx.save();
    ctx.globalAlpha = ms > 450 ? 1 - (ms - 450) / 250 : 1;
    ctx.translate(276, LANE_TOP - 34 + fall);
    ctx.scale(pop, pop);
    ctx.font = `900 46px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const g = ctx.createLinearGradient(0, -22, 0, 22);
    g.addColorStop(0, '#ffe066');
    g.addColorStop(1, '#ff7a12');
    outlinedText(ctx, String(f.add), 0, 0, g, '#4a1800', 8);
    ctx.restore();
  }

  /** 名札（左に 1P の四角いタブ、右に水色の称号の帯と白い名前の欄。黒い縁の長方形 1 枚） */
  private drawNameplate(badge = '1P', badgeColor = Renderer.PLAYER_COLOR[1][2], title = 'TJAtelier テストプレイ', name = 'プレイヤー') {
    const ctx = this.ctx;
    const OUT = '#14141c';
    const y0 = 466;
    const th = 30;
    const nh = 44;
    const H = th + nh;
    const L = 8; // 左の端
    const R = 330; // 右の端（コンボの太鼓の手前）
    const tw = 74; // 1P のタブの幅
    const x = L + tw + 4; // 帯の左の端
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    // 縁
    ctx.fillStyle = OUT;
    ctx.fillRect(L - 5, y0 - 5, R - L + 10, H + 10);
    // 1P のタブ（プレイヤーの色。上につや）
    const bg = ctx.createLinearGradient(0, y0, 0, y0 + H);
    bg.addColorStop(0, shade(badgeColor, 0.45));
    bg.addColorStop(1, shade(badgeColor, -0.3));
    ctx.fillStyle = bg;
    ctx.fillRect(L, y0, tw, H);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(L, y0, tw, H * 0.35);
    ctx.font = `900 ${badge.length > 2 ? 28 : 34}px ${FONT}`;
    outlinedText(ctx, badge, L + tw / 2, y0 + H / 2 + 2, '#fff', OUT, 7);
    // 称号の帯
    const g = ctx.createLinearGradient(0, y0, 0, y0 + th);
    g.addColorStop(0, '#bff2ff');
    g.addColorStop(0.45, '#5fd0ea');
    g.addColorStop(1, '#2a8fc4');
    ctx.fillStyle = g;
    ctx.fillRect(x, y0, R - x, th);
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.fillRect(x + 6, y0 + 4, R - x - 12, 3);
    ctx.fillStyle = OUT;
    ctx.fillRect(x, y0 + th, R - x, 4);
    // 名前の欄
    ctx.fillStyle = '#fff';
    ctx.fillRect(x, y0 + th + 4, R - x, nh - 4);
    ctx.fillStyle = 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y0 + th + 4 + (nh - 4) * 0.62, R - x, (nh - 4) * 0.38);
    // 文字は帯の真ん中。入らないときは横に縮めず、文字を小さくする
    const mid = (x + R) / 2;
    const room = R - x - 14;
    const fit = (text: string, max: number, min: number) => {
      let fs = max;
      ctx.font = `900 ${fs}px ${FONT}`;
      while (fs > min && ctx.measureText(text).width > room) ctx.font = `900 ${--fs}px ${FONT}`;
    };
    fit(title, 19, 11);
    ctx.fillStyle = '#0d3550';
    ctx.fillText(title, mid, y0 + th / 2 + 1);
    fit(name, 27, 14);
    outlinedText(ctx, name, mid, y0 + th + 2 + nh / 2, '#1b1f23', '#fff', 6);
    ctx.restore();
  }

  /** 右上の曲名（ジャンルの色の丸＋曲名、下にジャンル名の帯） */
  private drawTitle(info: { title: string; genre?: string }) {
    const x = this.vis.x1 - 1400;
    this.drawSprite(`title:${info.title}:${info.genre ?? ''}`, x, 0, 1400, 170, () => this.paintTitle(info));
  }

  private paintTitle(info: { title: string; genre?: string }) {
    const ctx = this.ctx;
    // 右上の × をなくした（ポーズは左上）ので、曲名を右へ寄せる
    const right = this.vis.x1 - 40;
    const genre = info.genre?.trim();
    const col = (genre && GENRE_COLOR.find(([re]) => re.test(genre))?.[1]) || '#3fc1c9';
    // 使える幅: 左上のポーズボタンにかからない所まで（描く範囲 1400 の中）
    const maxW = Math.min(1340, right - (Math.max(this.vis.x0, this.vis.x1 - 1400) + 200));
    ctx.font = `900 56px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    fitText(ctx, info.title, right, 68, maxW, (t, x, y) => outlinedText(ctx, t, x, y, '#fff', '#111', 11));
    if (genre) {
      ctx.font = `900 26px ${FONT}`;
      const gmax = Math.min(maxW, 760);
      const gw = Math.min(gmax, Math.max(240, ctx.measureText(genre).width + 60));
      ctx.fillStyle = col;
      roundRect(ctx, right + 10 - gw, 108, gw, 34, 17);
      ctx.fill();
      ctx.textAlign = 'center';
      fitText(ctx, genre, right + 10 - gw / 2, 126, gw - 40, (t, x, y) => outlinedText(ctx, t, x, y, '#fff', '#1a1a1a', 6));
    }
  }

  private drawComboDrum(combo: number, wall: number) {
    const ctx = this.ctx;
    const { x, y, r } = DRUM;
    // 胴と面（動かないので一度だけ描いて貼る）
    this.drawSprite('drum', x - r - 2, y - r - 2, r * 2 + 4, r * 2 + 34, () => {
      const c = this.ctx;
      // 胴
      c.fillStyle = '#16203a';
      c.beginPath();
      c.ellipse(x, y + 26, r, r * 0.9, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#34507f';
      c.beginPath();
      c.ellipse(x, y + 18, r * 0.98, r * 0.88, 0, 0, Math.PI * 2);
      c.fill();
      // 面
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fillStyle = '#121a2c';
      c.fill();
      c.beginPath();
      c.arc(x, y, r * 0.93, 0, Math.PI * 2);
      c.fillStyle = '#f3e3c6';
      c.fill();
    });

    // 叩いた場所が光る（面＝ドン、縁＝カッ）
    for (const f of this.flashes) {
      const a = 1 - (wall - f.t) / 160;
      if (a <= 0) continue;
      const start = f.side === 'L' ? Math.PI / 2 : -Math.PI / 2;
      ctx.beginPath();
      if (f.kind === 'don') {
        ctx.moveTo(x, y);
        ctx.arc(x, y, r * 0.93, start, start + Math.PI);
        ctx.fillStyle = `rgba(255,80,40,${0.75 * a})`;
        ctx.fill();
      } else {
        ctx.arc(x, y, r * 0.97, start, start + Math.PI);
        ctx.lineWidth = 12;
        ctx.strokeStyle = `rgba(70,200,240,${a})`;
        ctx.stroke();
      }
    }

    const p = Math.min(1, (wall - this.comboPop) / 90);
    this.paintComboNumber(combo, 1 + 0.22 * (1 - p));
  }

  /** コンボ太鼓の数（10 以上で出す。100 以上は金色） */
  private paintComboNumber(combo: number, scale: number) {
    if (combo < 10) return;
    const ctx = this.ctx;
    const { x, y } = DRUM;
    const digits = String(combo);    const size = digits.length >= 4 ? 50 : digits.length === 3 ? 64 : 76;
    ctx.save();
    ctx.translate(x, y - 8);
    ctx.scale(1, scale);
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // 100 未満は銀色、100 以上は金色
    const sg = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
    sg.addColorStop(0, '#ffffff');
    sg.addColorStop(0.55, '#e6edf6');
    sg.addColorStop(1, '#a9bad0');
    let fill: string | CanvasGradient = sg;
    let edge = '#1c2638';
    if (combo >= 100) {
      edge = '#3a1606';
      const g = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
      g.addColorStop(0, '#fff7c2');
      g.addColorStop(0.5, '#ffd23a');
      g.addColorStop(1, '#ff9a12');
      fill = g;
    }
    outlinedText(ctx, digits, 0, 0, fill, edge, 11);
    ctx.restore();
    ctx.font = `900 26px ${FONT}`;
    ctx.textAlign = 'center';
    outlinedText(ctx, 'コンボ', x, y + 44, '#fff', '#1c2638', 6);
  }

  private drawGauge(gauge: number, wall: number, CLEAR_LINE: number) {
    const ctx = this.ctx;
    const G = GAUGE;
    const B = GAUGE_BASE;
    const right = this.vis.x1;
    const clearOn = gauge >= CLEAR_LINE;
    const gold = '#ffd21f';
    // 台座とクリアの文字（動かないので貼るだけ）。画面の右端まで続き、クリア欄へは斜めに一段上がる
    this.drawSprite('gauge', B.x0 - 4, B.tabTop - 4, right - B.x0 + 8, B.bottom - B.tabTop + 6, () => {
      const c = this.ctx;
      c.beginPath();
      c.moveTo(B.x0 + 8, B.bottom);
      c.arcTo(B.x0, B.bottom, B.x0, B.top, 8);
      c.arcTo(B.x0, B.top, B.stepBottom, B.top, 8);
      c.lineTo(B.stepBottom, B.top);
      c.lineTo(B.stepTop, B.tabTop);
      c.lineTo(right + 10, B.tabTop);
      c.lineTo(right + 10, B.bottom);
      c.closePath();
      c.fillStyle = '#0b1015';
      c.fill();
      c.strokeStyle = '#1d3a4a';
      c.lineWidth = 3;
      c.lineJoin = 'round';
      c.stroke();
    });

    // 目盛り（通常は 40 個、クリアは 10 個。クリアの目盛りは上へ長い）
    const nClear = Math.round((G.segs * (100 - CLEAR_LINE)) / 100);
    const nNorm = G.segs - nClear;
    const filled = Math.floor((gauge / 100) * G.segs + 1e-6);
    const full = gauge >= 100;
    const seg = (i: number) => {
      const clear = i >= nNorm;
      const w = clear ? (G.x2 - G.clearX) / nClear : (G.split - G.x1) / nNorm;
      return { clear, w, x: clear ? G.clearX + (i - nNorm) * w : G.x1 + i * w, top: clear ? G.clearTop : G.y1 };
    };
    // 満タンのときだけ、目盛りの色が虹色に流れる（毎フレーム変わる）ので、色だけ先に塗る。
    // 目盛り 1 つずつではなく、色を並べた細い絵を模様にして、目盛りの形をまとめて 1 回で塗る
    if (full) this.paintGaugeRainbow(wall, nNorm, nClear, seg);
    // 目盛り（満タンでないときの色・上のつや）・クリアの文字・魂の後ろの光は、ゲージの量が変わったときだけ描き直す
    this.drawSlot('gauge-segs', `${full ? 'full' : filled}|${clearOn ? 1 : 0}|${right}`, G.x1 - 2, B.tabTop, right - G.x1 + 4, B.bottom - B.tabTop, () => {
      const c = this.ctx;
      for (let i = 0; i < G.segs; i++) {
        const { clear, w, x, top } = seg(i);
        if (!full) {
          c.fillStyle = i < filled ? (clear ? gold : '#5ab4d6') : clear ? '#3d3a1e' : '#1d3442';
          c.fillRect(x + 1, top, w - 2, G.y2 - top);
        }
        if (i < filled) {
          c.fillStyle = 'rgba(255,255,255,0.3)';
          c.fillRect(x + 1, top, w - 2, 7);
        }
      }
      c.font = `800 26px ${FONT}`;
      c.textAlign = 'left';
      c.textBaseline = 'middle';
      outlinedText(c, 'CLEAR', G.clearX + 7, G.clearTop + 18, '#fff', '#0b1015', 5);
      if (clearOn) {
        const g = c.createRadialGradient(FLOWER.x, FLOWER.y, 0, FLOWER.x, FLOWER.y, 70);
        g.addColorStop(0, 'rgba(255,210,31,0.22)');
        g.addColorStop(1, 'rgba(255,210,31,0)');
        c.fillStyle = g;
        c.fillRect(G.x2 + 4, B.tabTop + 2, right - G.x2 - 4, B.bottom - B.tabTop - 4);
      }
    });

    // 魂: 枠いっぱいの「魂」の字。クリアすると金色に光り、満タンで虹色になる。ノーツが届くと少しはねる
    const pop = Math.max(0, 1 - (wall - this.flowerPop) / 160);
    const S = SOUL;
    const cx = FLOWER.x;
    const cy = FLOWER.y;
    // 字の縁と光は変わらないので、一度だけ描いて貼る（はねるときは拡大して貼る）。
    // 満タンのときは、字の中の色だけ毎フレーム塗り直す
    const soul = (c: CanvasRenderingContext2D, k0: number, fill: string, glow: boolean, fillOnly: boolean) => {
      c.font = `900 100px ${FONT}`;
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
      const m = c.measureText('魂');
      const gw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
      const gh = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
      const k = Math.min((S.x1 - S.x0) / gw, (S.y1 - S.y0) / gh) * k0;
      c.save();
      c.translate(cx, cy);
      c.scale(k, k);
      const fx = -(m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2;
      const fy = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
      if (fillOnly) {
        c.fillStyle = fill;
        c.fillText('魂', fx, fy);
      } else {
        if (glow) {
          c.shadowColor = 'rgba(255,210,31,0.8)';
          c.shadowBlur = 14 / k;
        }
        outlinedText(c, '魂', fx, fy, fill, '#0b1015', 7 / k);
      }
      c.restore();
    };
    const fill = full ? '#0b1015' : clearOn ? '#ffe25a' : '#2a5a70';
    const M = 40; // 縁と光のぶんの余白
    this.drawSlot('soul', `${fill}|${clearOn ? 1 : 0}`, S.x0 - M, S.y0 - M, S.x1 - S.x0 + M * 2, S.y1 - S.y0 + M * 2, () => soul(this.ctx, 1, fill, clearOn, false), { k: 1 + 0.06 * pop, cx, cy });
    if (full) soul(ctx, 1 + 0.06 * pop, RAINBOW[Math.floor((wall / 4) % 360)], false, true);
  }

  /** 満タンのゲージの虹色（色を並べた絵と、目盛りの形） */
  private gaugeFx: {
    norm: HTMLCanvasElement; clear: HTMLCanvasElement; normData: ImageData; clearData: ImageData;
    normPath: Path2D; clearPath: Path2D; key: string;
  } | null = null;

  private paintGaugeRainbow(wall: number, nNorm: number, nClear: number, seg: (i: number) => { clear: boolean; w: number; x: number; top: number }) {
    const ctx = this.ctx;
    const G = GAUGE;
    // 目盛り 1 つを K 個の点で持つ（模様がなめらかに引き伸ばされても、色の境目が目盛りのすき間に収まるように）
    const K = 16;
    const key = `${nNorm}|${nClear}`;
    let F = this.gaugeFx;
    if (!F || F.key !== key) {
      const mk = (n: number) => {
        const c = document.createElement('canvas');
        c.width = n * K;
        c.height = 1;
        return c;
      };
      const norm = mk(nNorm);
      const clear = mk(nClear);
      const normPath = new Path2D();
      const clearPath = new Path2D();
      for (let i = 0; i < nNorm + nClear; i++) {
        const { clear: cl, w, x, top } = seg(i);
        (cl ? clearPath : normPath).rect(x + 1, top, w - 2, G.y2 - top);
      }
      F = this.gaugeFx = {
        norm, clear, normPath, clearPath, key,
        normData: norm.getContext('2d')!.createImageData(nNorm * K, 1),
        clearData: clear.getContext('2d')!.createImageData(nClear * K, 1),
      };
    }
    const put = (c: HTMLCanvasElement, data: ImageData, n: number, i0: number) => {
      const d = data.data;
      for (let i = 0; i < n; i++) {
        const o = Math.floor(((i0 + i) * 9 + wall / 4) % 360) * 3;
        for (let k = 0; k < K; k++) {
          const q = (i * K + k) * 4;
          d[q] = RAINBOW_RGB[o];
          d[q + 1] = RAINBOW_RGB[o + 1];
          d[q + 2] = RAINBOW_RGB[o + 2];
          d[q + 3] = 255;
        }
      }
      c.getContext('2d')!.putImageData(data, 0, 0);
    };
    put(F.norm, F.normData, nNorm, 0);
    put(F.clear, F.clearData, nClear, nNorm);
    const fillWith = (c: HTMLCanvasElement, path: Path2D, x0: number, w: number) => {
      const pat = ctx.createPattern(c, 'repeat');
      if (!pat) return;
      pat.setTransform(new DOMMatrix([w / K, 0, 0, 1, x0, 0]));
      ctx.fillStyle = pat;
      ctx.fill(path);
    };
    const smooth = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    fillWith(F.norm, F.normPath, G.x1, (G.split - G.x1) / nNorm);
    fillWith(F.clear, F.clearPath, G.clearX, (G.x2 - G.clearX) / nClear);
    ctx.imageSmoothingEnabled = smooth;
  }

  /**
   * 連打中の打数（参考動画: 判定枠の上に金色の扇が開き、白い大きな数字と「連打!!」）。
   * 風船のときは、ふくらんでいく風船と残りの打数の吹き出し
   */
  /** noCount: 連打の数の吹き出しは出さない（ふくらむ風船は出す。動画用の画面） */
  private drawRollBubble(wall: number, noCount = false) {
    const r = this.rollFx;
    if (!r) return;
    const age = wall - r.t;
    if (r.balloon) {
      if (age > 400) return;
      this.drawInflating(r.count, r.hits, age);
      return;
    }
    if (noCount) return;
    if (age > 900) return;
    const ctx = this.ctx;
    const cx = this.jx;
    const cy = 208;
    const pop = age < 70 ? 1.12 - 0.12 * (age / 70) : 1;
    ctx.save();
    ctx.globalAlpha = age < 700 ? 1 : 1 - (age - 700) / 200;
    ctx.translate(cx, cy - 60);
    ctx.scale(pop, pop);
    ctx.translate(0, 60);
    const R = 158;
    const a1 = (-155 * Math.PI) / 180;
    const a2 = (-25 * Math.PI) / 180;
    // 扇の紙
    ctx.beginPath();
    ctx.arc(0, 0, R, a1, a2);
    ctx.arc(0, 0, 34, a2, a1, true);
    ctx.closePath();
    const g = ctx.createRadialGradient(0, 0, 30, 0, 0, R);
    g.addColorStop(0, '#fff6c0');
    g.addColorStop(0.55, '#f9d23a');
    g.addColorStop(1, '#e0a00c');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#3a2400';
    ctx.stroke();
    // 骨
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(150,95,0,0.55)';
    for (let i = 1; i < 10; i++) {
      const a = a1 + ((a2 - a1) * i) / 10;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 40, Math.sin(a) * 40);
      ctx.lineTo(Math.cos(a) * (R - 4), Math.sin(a) * (R - 4));
      ctx.stroke();
    }
    // 縁の白い線
    ctx.beginPath();
    ctx.arc(0, 0, R - 9, a1 + 0.03, a2 - 0.03);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.stroke();
    // 要（かなめ）
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#c0392b';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#3a2400';
    ctx.stroke();
    // 数字と「連打!!」
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const digits = String(r.count);
    ctx.font = `900 ${digits.length >= 3 ? 64 : 76}px ${FONT}`;
    outlinedText(ctx, digits, 0, -92, '#fff', '#1a1a1a', 12);
    ctx.font = `900 26px ${FONT}`;
    outlinedText(ctx, '連打!!', 0, -40, '#fff', '#1a1a1a', 6);
    ctx.restore();
  }

  /**
   * 風船（参考動画: 判定枠の位置から右へ風船がふくらむ。小さいうちはオレンジ、大きくなるほど黄色→白っぽく。
   * 上に残りの打数の吹き出し）
   */
  private drawInflating(count: number, hits: number, age: number) {
    const ctx = this.ctx;
    const p = Math.min(1, count / Math.max(1, hits));
    const bump = age < 50 ? 5 * (1 - age / 50) : 0;
    const r = 48 + 118 * p + bump;
    const knot = BALLOON_X;
    const cx = knot + r * 0.98;
    const cy = JY;
    // 色: オレンジ → 黄色 → 淡い黄色
    const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
    const c1 = p < 0.5 ? mix([240, 128, 40], [248, 214, 64], p / 0.5) : mix([248, 214, 64], [252, 244, 176], (p - 0.5) / 0.5);
    const c2 = mix(c1, [255, 255, 255], 0.55);
    ctx.save();
    // 吹き口
    ctx.beginPath();
    ctx.moveTo(knot - 18, cy - 12);
    ctx.lineTo(knot + 6, cy - 6);
    ctx.lineTo(knot + 6, cy + 6);
    ctx.lineTo(knot - 18, cy + 12);
    ctx.closePath();
    ctx.fillStyle = `rgb(${mix(c1, [180, 70, 10], 0.4).join(',')})`;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#2a1608';
    ctx.stroke();
    // 玉
    const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.08, cx, cy, r);
    g.addColorStop(0, `rgb(${c2.join(',')})`);
    g.addColorStop(0.6, `rgb(${c1.join(',')})`);
    g.addColorStop(1, `rgb(${mix(c1, [200, 120, 20], 0.35).join(',')})`);
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r * 0.97, 0, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#2a1608';
    ctx.stroke();
    // つや
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.38, cy - r * 0.48, r * 0.14, r * 0.22, 0.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fill();
    // 吹き出し（残りの打数）
    const sx = BALLOON_X + 120;
    const sy = 150;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 84, 66, 0, 0, Math.PI * 2);
    ctx.moveTo(sx - 52, sy + 44);
    ctx.lineTo(sx - 92, sy + 96);
    ctx.lineTo(sx - 18, sy + 62);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#1a1a1a';
    ctx.stroke();
    ctx.font = `900 64px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1a1a1a';
    ctx.fillText(String(Math.max(0, hits - count)), sx, sy + 4);
    ctx.restore();
  }


  /** 風船が割れた瞬間（白い輪が広がって消えるだけの控えめな演出） */
  private drawRainbow(wall: number) {
    if (this.rainbow === null) return;
    const age = wall - this.rainbow;
    if (age > 260) {
      this.rainbow = null;
      return;
    }
    const ctx = this.ctx;
    const p = age / 260;
    ctx.save();
    ctx.globalAlpha = 1 - p;
    ctx.beginPath();
    ctx.arc(BALLOON_X + 160, JY, 120 + 90 * ease(p), 0, Math.PI * 2);
    ctx.lineWidth = 10 * (1 - p) + 2;
    ctx.strokeStyle = '#fffbe6';
    ctx.stroke();
    ctx.restore();
  }


  /** 大音符が飛んでいった跡のきらきら */
  private drawSparkles(wall: number) {
    if (!this.sparkles.length) return;
    const ctx = this.ctx;
    ctx.save();
    this.sparkles = this.sparkles.filter((p) => wall - p.t < 520);
    // 星の形を 1 つずつ描く代わりに、星の絵を大きさを変えて貼る（同じ時に出た粒は濃さが同じなので、濃さの指定もまとめる）
    const sp = this.particle('star', '#fffbe0', 6);
    let last = -1;
    for (const p of this.sparkles) {
      const age = wall - p.t;
      const a = Math.round(0.8 * (1 - age / 520) * 64) / 64;
      const r = 6 * (1 - age / 700);
      if (a <= 0 || r <= 0) continue;
      if (a !== last) ctx.globalAlpha = last = a;
      const side = sp.unit * r;
      ctx.drawImage(sp.c, p.x + p.vx * age - side / 2, p.y + p.vy * age - side / 2, side, side);
    }
    ctx.restore();
  }

  /** ゴーゴータイムが始まった時刻（ゴーゴースタートの演出用） */
  private gogoStartWall = -1e9;
  /** ゴーゴーが始まった最後の時刻（レーンを一瞬明るくする光） */
  private gogoFlashWall = -1e9;

  /**
   * 炎の形（玉の右上から 1 本の先がのびる）。玉と同じ色で、玉の下に描くと 1 つの炎の玉に見える。
   * 先の長さ・向きは約 16 コマ/秒で切り替える（アニメのコマ送りのように、ぬるぬるではなくパラパラ動く）
   */
  private flamePath(wall: number) {
    const ctx = this.ctx;
    const f = Math.floor(wall / 62); // コマ番号
    const n = (i: number, k: number) => Math.sin(f * (0.9 + i * 0.37) + k * 2.3 + i * 1.7); // コマごとに変わる値（-1〜1）
    const R = 95;
    const P = (ang: number, r: number) => [this.jx + Math.cos(ang) * r, JY + Math.sin(ang) * r] as const;
    // 先: 付け根の角度、長さ、向き（右上 -45° を基準に少し開く）
    const tips = [
      { a: -0.75, len: 60, dir: -0.6 },
    ].map((t, i) => ({ a: t.a, len: t.len * (0.82 + 0.22 * n(i, 0)), dir: t.dir + 0.12 * n(i, 1) }));
    ctx.beginPath();
    const [sx, sy] = P(0.35, R - 4);
    ctx.moveTo(sx, sy);
    let prevA = 0.35;
    // 右側から反時計回りに、谷 → 先 → 谷 … と外形をたどる
    for (let i = tips.length - 1; i >= 0; i--) {
      const t = tips[i];
      const [vx, vy] = P((prevA + t.a) / 2 + 0.05, R + 6); // 谷
      const [bx, by] = P(t.a, R + 4);
      const tx = bx + Math.cos(t.dir) * t.len;
      const ty = by + Math.sin(t.dir) * t.len;
      ctx.quadraticCurveTo(vx + (tx - vx) * 0.15, vy + (ty - vy) * 0.15, vx, vy);
      ctx.quadraticCurveTo(bx + (tx - bx) * 0.55 + 10, by + (ty - by) * 0.55 + 8, tx, ty);
      ctx.quadraticCurveTo(bx + (tx - bx) * 0.35 - 14, by + (ty - by) * 0.35 - 4, ...P(t.a - 0.32, R + 2));
      prevA = t.a - 0.32;
    }
    ctx.lineTo(...P(-2.9, R - 4));
    ctx.arc(this.jx, JY, R - 4, -2.9, 0.35, false);
    ctx.closePath();
  }

  /** ゴーゴータイムの判定枠: 炎の玉。ゴーゴーが始まった瞬間は、大きな炎がさっと広がって玉に収まる（控えめに・約 0.26 秒） */
  private drawFireball(wall: number) {
    const ctx = this.ctx;
    ctx.save();
    const since = wall - this.gogoStartWall;
    const sinceFlash = wall - this.gogoFlashWall;
    if (sinceFlash >= 0 && sinceFlash < 260) {
      // レーンも一瞬だけ明るく（ゴーゴーが始まるたび）
      ctx.fillStyle = `rgba(255,150,120,${0.16 * (1 - sinceFlash / 260)})`;
      ctx.fillRect(LANE_X, LANE_TOP, this.vis.x1 - LANE_X, LANE_BOTTOM - LANE_TOP);
    }
    if (since >= 0 && since < 260) {
      // ゴーゴースタート: 薄い大きな炎が玉から広がって消える
      const k = since / 260;
      const e = 1 - (1 - k) * (1 - k);
      ctx.save();
      ctx.globalAlpha = 0.4 * (1 - k);
      ctx.translate(this.jx, JY);
      const sc = 1.9 - 0.9 * e;
      ctx.scale(sc, sc);
      ctx.translate(-this.jx, -JY);
      this.flamePath(wall);
      ctx.fillStyle = '#ff9a7a';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(this.jx, JY, 95, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // レーンの下の縁を右へ流れる小さな光
      ctx.fillStyle = `rgba(255,255,255,${0.6 * (1 - k)})`;
      for (let j = 0; j < 14; j++) {
        const x = this.jx + 60 + ((j * 97 + since * 3) % 900);
        const y = LANE_BOTTOM - 10 - ((j * 37) % 30);
        const r = 2 + (j % 3);
        ctx.fillRect(x - r, y - 0.6, r * 2, 1.2);
        ctx.fillRect(x - 0.6, y - r, 1.2, r * 2);
      }
    }
    // 炎（玉と同じ色）。縁だけ少し明るく
    this.flamePath(wall);
    ctx.fillStyle = '#f07436';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,190,140,0.55)';
    ctx.stroke();
    // 外の光と玉（動かないので一度だけ描いて貼る）
    this.drawSprite('fireball', this.jx - 120, JY - 120, 240, 240, () => this.paintFireball());
    ctx.restore();
  }

  private paintFireball() {
    const ctx = this.ctx;
    ctx.save();
    const glow = ctx.createRadialGradient(this.jx, JY, 80, this.jx, JY, 118);
    glow.addColorStop(0, 'rgba(240,116,54,0.9)');
    glow.addColorStop(1, 'rgba(240,116,54,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(this.jx, JY, 118, 0, Math.PI * 2);
    ctx.fill();
    // 玉
    ctx.beginPath();
    ctx.arc(this.jx, JY, 95, 0, Math.PI * 2);
    ctx.fillStyle = '#f07436';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(this.jx, JY, 81, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffcf8a';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(this.jx, JY, 55, 0, Math.PI * 2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#ffe2a0';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(this.jx, JY, 47, 0, Math.PI * 2);
    ctx.fillStyle = '#f3a35f';
    ctx.fill();
    ctx.restore();
  }

  /**
   * ゴーゴータイムが始まったら、下の背景の床から噴き出す花火（参考動画: 白く光る火花の柱が横に並んで
   * 一斉に噴き上がり、上で火花が散って消える）
   */
  private startFireworks(wall: number) {
    // 噴いている最中に次のゴーゴーが始まったら、前の柱と火花はすぐに消して、新しく噴き出す（重ならない）
    this.fireworks = [];
    const V = this.vis;
    const step = 230;
    for (let x = V.x0 + step / 2; x < V.x1; x += step) {
      this.fireworks.push({ x: x + (Math.random() - 0.5) * 40, t: wall + Math.random() * 60, n: 150 });
    }
  }

  private drawFireworks(wall: number) {
    if (!this.fireworks.length) return;
    const ctx = this.ctx;
    const EMIT = FW_EMIT; // 噴き出している時間
    const LIFE = 700; // 1 粒の寿命
    // 画面のいちばん下から噴き出す
    const bottom = this.vis.y1;
    const top = TEXT_BOTTOM;
    const hgt = bottom - top;
    ctx.save();
    ctx.beginPath();
    // レーンの黒い枠（下端は TEXT_BOTTOM + 4）には重ねない
    ctx.rect(this.vis.x0, top + 4, this.vis.x1 - this.vis.x0, hgt - 4);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    this.fireworks = this.fireworks.filter((f) => wall - f.t < EMIT + LIFE);
    for (const f of this.fireworks) {
      const age = wall - f.t;
      if (age < 0) continue;
      // 火花の柱の光
      if (age < EMIT + 150) {
        const a = age < 80 ? age / 80 : age < EMIT ? 1 : 1 - (age - EMIT) / 150;
        // テッペンまでほぼ一瞬で伸びる
        const h = hgt * 0.95 * Math.min(1, age / 60);
        const g = ctx.createLinearGradient(0, bottom, 0, bottom - h);
        g.addColorStop(0, `rgba(255,252,240,${a})`);
        g.addColorStop(0.65, `rgba(255,228,160,${0.75 * a})`);
        g.addColorStop(1, 'rgba(255,190,90,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(f.x - 14, bottom);
        ctx.lineTo(f.x - 48, bottom - h);
        ctx.lineTo(f.x + 48, bottom - h);
        ctx.lineTo(f.x + 14, bottom);
        ctx.closePath();
        ctx.fill();
      }
      // 火花の粒（決まった乱数で、噴き出した時刻ごとに 1 粒）
      for (let i = 0; i < f.n; i++) {
        const pa = (age - (i / f.n) * EMIT) / 1000;
        if (pa < 0 || pa * 1000 > LIFE) continue;
        this.spark(f.x + i * 7.13, f.x * 1.7 + i * 3.91, f.x, pa, i, bottom, hgt, LIFE, 2.2);
      }
      ctx.globalAlpha = 1;
    }
    this.flushSparks();
    ctx.restore();
  }

  /** 火花の濃さの段の数 */
  private static readonly SPARK_LEVELS = 33;
  /** 濃さの段ごとにためた火花（絵の番号・x・y） */
  private sparkBuckets: number[][] = Array.from({ length: Renderer.SPARK_LEVELS }, () => []);

  /**
   * ためた火花をまとめて貼る。1 粒ずつ星や丸の形を描くと、噴き出した瞬間に 1 フレーム数千の命令になるので、
   * 星・丸の絵を貼る。明るさを足していく重ね方なので、貼る順が変わっても見た目は同じ
   */
  private flushSparks() {
    const ctx = this.ctx;
    const NB = Renderer.SPARK_LEVELS;
    let sprites: { c: HTMLCanvasElement; unit: number }[] | null = null;
    for (let b = 1; b < NB; b++) {
      const list = this.sparkBuckets[b];
      if (!list.length) continue;
      sprites ??= [this.particle('star', '#ffd27a', 9), this.particle('star', '#fffaf0', 9), this.particle('dot', '#ffd27a', 4), this.particle('dot', '#fffaf0', 4)];
      ctx.globalAlpha = b / (NB - 1);
      for (let i = 0; i < list.length; i += 3) {
        const k = list[i];
        const sp = sprites[k];
        const side = sp.unit * (k < 2 ? 9 : 4);
        ctx.drawImage(sp.c, list[i + 1] - side / 2, list[i + 2] - side / 2, side, side);
      }
      list.length = 0;
    }
    this.sparkBuckets[0].length = 0;
    ctx.globalAlpha = 1;
  }

  /** 火花の粒を 1 つ描く（r1・r2 = 決まった乱数の元、pa = 噴き出してからの秒、boost = 勢い） */
  private spark(k1: number, k2: number, x: number, pa: number, i: number, bottom: number, hgt: number, LIFE: number, boost: number) {
    const r1 = hash(k1);
    const r2 = hash(k2);
    const vy = -(hgt * 1.5 + r1 * hgt * 0.9) * boost;
    const vx = (r2 - 0.5) * 260 * boost;
    // 勢い（boost）を上げても同じ高さまで上がるよう、重さも合わせる（速く上がって速く落ちる）
    const g = hgt * 2.4 * boost * boost;
    const px = x + vx * pa;
    const py = bottom + vy * pa + 0.5 * g * pa * pa;
    const life = (pa * 1000) / LIFE;
    // ここでは描かず、濃さの段ごとにためる（flushSparks でまとめて貼る）
    const NB = Renderer.SPARK_LEVELS;
    const b = Math.max(0, Math.min(NB - 1, Math.round((1 - life) * (NB - 1))));
    this.sparkBuckets[b].push((i % 3 === 0 ? 0 : 2) + (i % 4 === 0 ? 0 : 1), px, py);
  }



  private drawJudgeText(wall: number) {
    const j = this.judgeFx;
    if (!j) return;
    const age = wall - j.t;
    if (age > 400) return;
    const ctx = this.ctx;
    const rise = ease(Math.min(1, age / 60));
    const y = LANE_TOP - 6 - 30 * rise;
    const a = age < 300 ? 1 : 1 - (age - 300) / 100;
    ctx.globalAlpha = a;
    ctx.font = `900 ${j.judge === 'bad' ? 56 : 68}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let fill: string | CanvasGradient;
    if (j.judge === 'good') {
      const g = ctx.createLinearGradient(0, y - 34, 0, y + 34);
      g.addColorStop(0, '#fff6b0');
      g.addColorStop(0.5, '#ffc21a');
      g.addColorStop(1, '#ff8a00');
      fill = g;
    } else if (j.judge === 'ok') fill = '#ffffff';
    else fill = '#7f9cff';
    outlinedText(ctx, JUDGE_TEXT[j.judge], this.jx, y, fill, '#3a1300', 10);
    ctx.globalAlpha = 1;
  }

  /** 叩いたノーツが弧を描いて魂ゲージへ飛んでいく */
  private drawFlyers(wall: number) {
    const ctx = this.ctx;
    const DUR = 420;
    const keep: Flyer[] = [];
    for (const f of this.flyers) {
      const p = (wall - f.t) / DUR;
      if (p >= 1) {
        this.flowerPop = wall;
        continue;
      }
      keep.push(f);
      const t = p * p * (3 - 2 * p) * 0.35 + p * 0.65;
      // 3次ベジェ: 判定枠 → 上へ → 右へ → 花
      const P0 = [this.jx, JY], P1 = [this.jx + 60, JY - 420], P2 = [FLOWER.x - 420, FLOWER.y - 330], P3 = [FLOWER.x, FLOWER.y];
      const u = 1 - t;
      const x = u * u * u * P0[0] + 3 * u * u * t * P1[0] + 3 * u * t * t * P2[0] + t * t * t * P3[0];
      const y = u * u * u * P0[1] + 3 * u * u * t * P1[1] + 3 * u * t * t * P2[1] + t * t * t * P3[1];
      const r = (isBig(f.note.type) ? NR * BIG_SCALE : NR) * (1 - 0.25 * t);
      if (isBig(f.note.type) && this.sparkles.length < 50 && Math.random() < 0.6) {
        for (let k = 0; k < 1; k++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 0.03 + Math.random() * 0.08;
          this.sparkles.push({ x: x + Math.cos(a) * r * 0.6, y: y + Math.sin(a) * r * 0.6, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: wall });
        }
      }
      drawNoteHead(ctx, x, y, r, f.note.type === 'balloon' ? 'balloon' : f.note.type);
    }
    this.flyers = keep;
  }

  /** 100 コンボごとの巻物 */
  private drawBanner(wall: number) {
    const b = this.banner;
    if (!b) return;
    const age = wall - b.t;
    if (age > 2100) { this.banner = null; return; }
    const ctx = this.ctx;
    const a = age < 150 ? age / 150 : age > 1800 ? 1 - (age - 1800) / 300 : 1;
    const sc = age < 150 ? 0.85 + 0.15 * (age / 150) : 1;
    const cx = 700;
    const cy = 115;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(cx, cy);
    ctx.scale(sc, sc);
    // 巻物
    ctx.fillStyle = '#c0331f';
    roundRect(ctx, -222, -86, 22, 172, 8);
    ctx.fill();
    roundRect(ctx, 200, -86, 22, 172, 8);
    ctx.fill();
    ctx.fillStyle = '#fbf2dc';
    ctx.fillRect(-202, -74, 404, 148);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#d9542b';
    ctx.strokeRect(-190, -62, 380, 124);
    const g = ctx.createLinearGradient(0, -50, 0, 50);
    g.addColorStop(0, '#fff3a0');
    g.addColorStop(0.5, '#ffb11a');
    g.addColorStop(1, '#f06a00');
    ctx.font = `900 96px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    outlinedText(ctx, String(b.combo), 70, 2, g, '#3a1300', 12);
    ctx.font = `900 40px ${FONT}`;
    ctx.textAlign = 'left';
    outlinedText(ctx, 'コンボ!', 78, 26, '#ff7a1a', '#3a1300', 7);
    ctx.restore();
  }

  /**
   * タッチ用の太鼓の形（画面 px）。画面の下に大きな太鼓の面を半分見せる。
   * 面の横幅がドンの帯（donWidth）と同じ。面の外（縁とその外側）がカッ。上下の位置は判定に関係ない
   */
  private drum() {
    const P = this.pad;
    // 大きさ 100%（面の横幅が画面の幅の 60.5%）のとき、面の上の端がレーンのすぐ下に来る位置を中心にして、
    // 縦横とも同じ割合で拡大縮小する。rx・ry は面の大きさ（その外側が縁）
    const base = (0.605 * P.w) / 2;
    const cy = P.top + Math.max(5, base * 0.045) + 0.03 * P.h + base * 0.66;
    const rx = P.half;
    const ry = rx * 0.66;
    const rim = Math.max(5, rx * 0.045);
    return { cx: P.x, cy, rx, ry, rim };
  }

  /** 叩いたときの光（ドン・カッ × 左右）の画像。画面 px の半分の細かさで作る（ぼんやり光るだけなので十分） */
  private padFlash: Record<string, { img: HTMLCanvasElement; x: number; y: number; w: number; h: number }> | null = null;

  private buildPadFlash() {
    const D = this.drum();
    const P = this.pad;
    const k = 0.5;
    const out: Record<string, { img: HTMLCanvasElement; x: number; y: number; w: number; h: number }> = {};
    const R = D.rim * 1.4;
    const top = Math.max(0, D.cy - D.ry - R);
    const h = Math.max(1, P.h - top);
    for (const kind of ['don', 'ka'] as const) {
      for (const side of ['L', 'R'] as const) {
        const outer = kind === 'don' ? D.rx : D.rx + R;
        const x0 = side === 'L' ? Math.max(0, D.cx - outer) : D.cx;
        const x1 = side === 'L' ? D.cx : Math.min(P.w, D.cx + outer);
        const w = Math.max(1, x1 - x0);
        const img = document.createElement('canvas');
        img.width = Math.max(1, Math.round(w * k));
        img.height = Math.max(1, Math.round(h * k));
        const c = img.getContext('2d')!;
        c.scale(k, k);
        c.translate(-x0, -top);
        c.beginPath();
        if (kind === 'don') {
          c.ellipse(D.cx, D.cy, D.rx, D.ry, 0, 0, Math.PI * 2);
          c.fillStyle = 'rgba(255,80,40,0.45)';
          c.fill();
        } else {
          c.ellipse(D.cx, D.cy, D.rx + R, D.ry + R, 0, 0, Math.PI * 2);
          c.ellipse(D.cx, D.cy, D.rx, D.ry, 0, 0, Math.PI * 2);
          c.fillStyle = 'rgba(70,200,240,0.7)';
          c.fill('evenodd');
        }
        out[`${kind}${side}`] = { img, x: x0, y: top, w, h };
      }
    }
    return out;
  }

  /** 太鼓の形（半透明）。画面 px の座標系で描く */
  private drawPadShape(ctx: CanvasRenderingContext2D) {
    const D = this.drum();
    const ell = (rx: number, ry: number) => {
      ctx.beginPath();
      ctx.ellipse(D.cx, D.cy, rx, ry, 0, 0, Math.PI * 2);
    };
    ctx.save();
    // 縁（黒い胴の縁と、ふちのでこぼこ）
    // 縁は控えめに（黒が目立ちすぎないよう、薄い灰色を半透明で）
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = '#3a3c44';
    // 縁のでこぼこ: 外周に小さな丸を少しずつ重ねて並べ、縁と 1 つの形にして塗る（重なった所が濃くならないように）
    const ax = D.rx + D.rim;
    const ay = D.ry + D.rim;
    const n = Math.max(32, Math.round((2 * Math.PI * Math.sqrt((ax * ax + ay * ay) / 2)) / (D.rim * 0.9)));
    ctx.beginPath();
    ctx.ellipse(D.cx, D.cy, ax, ay, 0, 0, Math.PI * 2);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const x = D.cx + Math.cos(a) * ax;
      const y = D.cy + Math.sin(a) * ay;
      ctx.moveTo(x + D.rim * 0.35, y);
      ctx.arc(x, y, D.rim * 0.35, 0, Math.PI * 2);
    }
    ctx.fill('nonzero');
    // 縁の鋲
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#e6e6ea';
    const m = Math.max(16, Math.round(D.rx / 22));
    for (let k = 0; k < m; k++) {
      const a = (k / m) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(D.cx + Math.cos(a) * (D.rx + D.rim * 0.5), D.cy + Math.sin(a) * (D.ry + D.rim * 0.5), Math.max(1.5, D.rim * 0.12), 0, Math.PI * 2);
      ctx.fill();
    }
    // 面（後ろの背景が透けるように薄く）
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = '#f7f1e3';
    ell(D.rx, D.ry);
    ctx.fill();
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = Math.max(1, 3 * this.s);
    ctx.strokeStyle = '#ffffff';
    ell(D.rx * 0.97, D.ry * 0.97);
    ctx.stroke();
    ctx.restore();
  }

  /** 指置きの場所（レーンより上）。ほかの絵の上に重ねる */
  private drawRest() {
    const P = this.pad;
    if (this.restZone) {
      this.ctx.save();
      this.ctx.font = `800 ${Math.round(26 * this.s)}px ${FONT}`;
      this.ctx.textAlign = 'center';
      this.ctx.textBaseline = 'middle';
      const rb = this.sy(LANE_TOP);
      this.ctx.save();
      this.ctx.fillStyle = 'rgba(40,200,120,0.18)';
      this.ctx.fillRect(0, 0, P.w, rb);
      this.ctx.strokeStyle = 'rgba(80,230,150,0.7)';
      this.ctx.setLineDash([8 * this.s, 6 * this.s]);
      this.ctx.lineWidth = Math.max(1, 3 * this.s);
      this.ctx.strokeRect(0, 0, P.w, rb);
      this.ctx.restore();
      this.ctx.fillStyle = 'rgba(255,255,255,0.8)';
      this.ctx.fillText('指置き', P.x, rb * 0.55);
      this.ctx.restore();
    }
  }

  /** 画面下の太鼓（タッチ用）。後ろの背景が見えるように半透明 */
  private drawPad(wall: number) {
    const ctx = this.ctx;
    // 叩き分けの帯は動かないので背景と一緒に前もって描いてある（drawPadShape）。ここでは光と波紋だけ
    if (!this.bg && this.padVisible) this.drawPadShape(ctx);
    if (!this.bg) this.drawRest();

    // 叩いた側が光る（ドン＝面の左半分／右半分、カッ＝縁の左側／右側）。太鼓を隠しているときは波紋だけ。
    // 光の形は前もって小さめの画像にしておき、毎フレームはそれを貼るだけにする（大きな形を毎回塗ると重くてカクつく）
    if (this.padVisible) {
      const fx = this.padFlash ?? (this.padFlash = this.buildPadFlash());
      for (const f of this.flashes) {
        const a = 1 - (wall - f.t) / 150;
        if (a <= 0) continue;
        const sp = fx[`${f.kind}${f.side}`];
        ctx.globalAlpha = a;
        ctx.drawImage(sp.img, sp.x, sp.y, sp.w, sp.h);
      }
      ctx.globalAlpha = 1;
    }

    // 指が触れた場所の波紋（ドン＝赤、カッ＝青）。どちらと判定されたかが分かるように
    for (const t of this.touches) {
      const p = (wall - t.t) / 260;
      if (p < 0 || p > 1) continue;
      ctx.beginPath();
      ctx.arc(t.x, t.y, (30 + 70 * ease(p)) * this.s, 0, Math.PI * 2);
      ctx.lineWidth = (10 * (1 - p) + 2) * this.s;
      ctx.strokeStyle = t.kind === 'don' ? `rgba(255,70,40,${1 - p})` : `rgba(60,190,240,${1 - p})`;
      ctx.stroke();
    }
  }

  /** 指が触れた場所（画面 px）を記録して波紋を出す */
  pushTouch(kind: HitKind, sx: number, sy: number) {
    this.touches.push({ kind, x: sx, y: sy, t: performance.now() });
    if (this.touches.length > 10) this.touches.shift();
  }
}

interface Rect { x0: number; y0: number; x1: number; y1: number }

/** 火花の柱が噴き出している時間（ms） */
const FW_EMIT = 650;

/** 0〜1 の決まった乱数 */
function hash(n: number) {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** 4 本の角のきらきら */
function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  if (r <= 0) return;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
}

/**
 * 幅 maxW に収めて文字を描く。入らなければ高さはそのままで横だけ縮め（60% まで）、
 * それでも入らなければ末尾を「…」で省く。x は textAlign に合わせた位置
 */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, draw: (t: string, x: number, y: number) => void) {
  const MIN = 0.6;
  let t = text;
  let w = ctx.measureText(t).width;
  if (w <= maxW) { draw(t, x, y); return; }
  if (w * MIN > maxW) {
    const chars = [...text];
    while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width * MIN > maxW) chars.pop();
    t = `${chars.join('').trimEnd()}…`;
    w = ctx.measureText(t).width;
  }
  const k = Math.max(MIN, Math.min(1, maxW / w));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, 1);
  draw(t, 0, 0);
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 色を明るく（k > 0）・暗く（k < 0）する */
function shade(hex: string, k: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
