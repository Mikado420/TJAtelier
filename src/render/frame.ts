// プレイ画面のスキンが 1 コマを描くのに使う、共通の型と値（スキン・renderer・playmode・ネームプレートで共有する）
import type { Course, Note } from '../chart/types';
import type { Game, HitKind, Judge } from '../engine/game';

/** スキンの画面の大きさ（px）。1280×720 で配置を決めて 1.5 倍で描く */
export const TW = 1920;
export const TH = 1080;
/** 1280×720 の値を 1920×1080 にする倍率 */
export const SKIN_K = 1.5;
/** 判定枠の中心の x（音符が判定される位置） */
export const TJX = 619;
/** レーンの左の端の x */
export const LANE_X = 332 * SKIN_K;
/** ハイスピード 1.0・4/4 で 1 小節が流れる距離 */
export const T_MEASURE = 1424;

/** 演出（renderer が叩いたときに積む） */
export interface PlayFx {
  bursts: { t: number; judge: Judge; big: boolean }[];
  flyers: { t: number; note: Note }[];
  flashes: { t: number; kind: HitKind; side: 'L' | 'R' }[];
  judgeFx: { judge: Judge; t: number } | null;
  rollFx: { count: number; t: number; balloon: boolean; hits: number } | null;
  rainbow: number | null;
  comboPop: number;
  gogoStart: number;
}

/** ネームプレートの見た目 */
export interface PlateStyle {
  /** 称号の帯: 木・金・紫、色を指定した金・紫 */
  titleStyle: 'wood' | 'gold' | 'purple' | 'goldc' | 'purplec';
  titleColor: string;
  danOn: boolean;
  /** 段位（3 文字まで） */
  dan: string;
  danFrame: 'silver' | 'gold' | 'rainbow';
  /** 赤合格 = 白い字、金合格 = 金の字 */
  danPass: 'red' | 'gold';
}
export const DEFAULT_PROFILE: PlateStyle = { titleStyle: 'purple', titleColor: '#2e9bff', danOn: false, dan: '初段', danFrame: 'gold', danPass: 'red' };

/** 曲の情報（ジャンルの帯は曲のフォルダ、stage は曲えらびから何曲目か） */
export interface PlayInfo {
  title: string;
  course: string;
  level: number;
  genre?: string;
  folder?: { name: string; color: string; custom: boolean };
  stage?: number;
  /** サブタイトル（先頭が「--」なら出さない。ほかは曲名と入れ替えて出す） */
  sub?: string;
}

/** 演奏オプション */
export interface PlayMods { speed: number; doron: boolean; mirror: boolean; random: 'off' | 'kimagure' | 'detarame'; auto: boolean }

/** 譜面に風船・ゴーゴーがあるか（balloonAt・gogoAt: 遊び始めてから最初の風船・ゴーゴーまでの秒数） */
export interface SkinNeed { balloon: boolean; gogo: boolean; balloonAt?: number; gogoAt?: number }

/** 1 コマの情報 */
export interface PlayFrame {
  /** 自己ベスト（超えたら「ベストスコア更新」を出す。無ければ出さない） */
  best?: number | null;
  /** 演奏オプションのドロン: 音符を描かない（下の文字は出す） */
  doron?: boolean;
  /** 演奏オプション（印を出す） */
  mods?: PlayMods | null;
  /** 動画用の画面: レーンと左のパネルだけ描く（背景・ゲージ・キャラ・曲名は描かない） */
  laneOnly?: boolean;
  /** エディタの見本（レーンだけ）。遊んだあとは、読み込んである絵をそのまま使う（手放したり読み直したりしない） */
  preview?: boolean;
  /** 背景の動画（画像）を出している所: full = 全面（上下の背景を描かない）、bottom = 下だけ（下の背景・踊り子・モブを描かない） */
  bgMode?: '' | 'full' | 'bottom';
  /** アトリエの背景の明るさ（設定の「動画の明るさ」。0.1〜1） */
  bgBright?: number;
  game: Game;
  course: Course;
  now: number;
  wall: number;
  info: PlayInfo;
  /** 判定枠からの距離（4 分音符の数 × ハイスピード） */
  adv: (time: number, beat: number | undefined, n: { bpm: number; scroll: number }) => number;
  advY: (time: number, beat: number | undefined, n: { bpm: number; scrollY?: number }) => number;
  jpos: number;
  /** ハイスピード（adv に掛けてある値。画面に入る音符の目次を作るのに使う。無ければ全部を見て描く） */
  speed?: number;
  labels: (n: Note) => string | undefined;
  fx: PlayFx;
  name: string;
  title: string;
  /** ネームプレートの見た目（称号の帯・段位） */
  profile?: PlateStyle;
  /** 曲の終わりの演出（t = 始まった時刻 ms） */
  end?: { kind: string; t: number } | null;
  /** 譜面分岐（分岐のある譜面だけ）: 今の分岐・前の分岐・切り替わりの進み（0〜1） */
  branch?: { cur: number; from: number; p: number } | null;
  /** オンライン対戦: プレイヤーの番号（ネームプレートの 1P / 2P …） */
  pno?: number;
  /** オンライン対戦: パネルに出す良・可・不可・連打の数 */
  counts?: [number, number, number, number] | null;
  /** ひとりで遊ぶとき: パネルの上の良・可・不可・連打と、下の拍子（設定で消せる。オンライン対戦では null） */
  hud?: { counts: boolean; beat: boolean } | null;
}

/** オンライン対戦の相手の段（自分の段と同じ形を縮めて描く） */
export interface OppPanel {
  score: number;
  combo: number;
  /** 判定の光（i = 判定 1 良 / 2 可 / 3 不可、t = 時刻 ms） */
  fx: { j: number; t: number; big: boolean } | null;
}

/** スキンが自分で演出する終わり方 */
export const END_KINDS = new Set(['clear', 'fc', 'allgood']);
/** 演出が始まってから暗くし始めるまで・暗くなるまで（参考動画で測った） */
export const END_FADE_AT = 7000;
export const END_FADE = 1800;
