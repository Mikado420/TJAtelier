import type { BarLine, BeatPoint, Course, JposMove, Note, NoteType } from './types';
import type { Grad } from '../editor/grad';

/**
 * 編集用の譜面モデル。
 * 時刻（秒）ではなく「tick（拍の分割）」で位置を持つので、BPM を変えてもノーツが拍からずれない。
 * TPB = 1拍（4分音符）あたりの tick 数。1 小節 = 2^10・3^2・5・7・11・13 tick なので、
 * 1〜16, 18, 20, 22, 24, 26, 28, 32, 48, 64, 96, 192, 384, 512, 768, 1024 分割や 5・7・9・11・13 連符も整数で表せる。
 */
export const TPB = 11531520;
/** 前の版（TICK_VER 2 まで）の 1 拍の tick */
export const TPB_V2 = 6720;

export interface ENote {
  tick: number;
  type: NoteType;
  /** 連打・風船の終点 */
  endTick?: number;
  /** 風船の打数 */
  hits?: number;
}

export type EEvent =
  | { tick: number; kind: 'bpm'; value: number }
  /** pin: グラデの範囲（始点・終点を含む）に、グラデの値の代わりに単体で置いた #SCROLL（グラデを置き直しても消さない） */
  | { tick: number; kind: 'scroll'; value: number; pin?: boolean; im?: number }
  | { tick: number; kind: 'measure'; num: number; den: number }
  | { tick: number; kind: 'gogo'; on: boolean }
  | { tick: number; kind: 'barline'; on: boolean }
  | { tick: number; kind: 'delay'; value: number }
  /** #JPOSSCROLL: 判定枠を time 秒かけて dist ピクセル動かす（dir: 1 = 右、0 = 左） */
  | { tick: number; kind: 'jpos'; time: number; dist: number; dir: 0 | 1 }
  /** #LYRIC: 歌詞（次の #LYRIC まで出し続ける。空なら消す） */
  | { tick: number; kind: 'lyric'; text: string }
  /** #SECTION: 分岐の判定に使う数をここから数え直す */
  | { tick: number; kind: 'section' }
  /** #LEVELHOLD: ここから先は分岐しない */
  | { tick: number; kind: 'levelhold' };

export type EventKind = EEvent['kind'];

export interface ECourse {
  name: string;
  level: number;
  notes: ENote[];
  events: EEvent[];
  /** LEVEL / BALLOON 以外の難易度ごとのヘッダ（SCOREINIT など）をそのまま保持 */
  extra: [string, string][];
  /**
   * 譜面の流れ方（#START の直前の #HBSCROLL）。拍の数で位置を決めるので、BPM が変わった瞬間に
   * レーン全体の速さが変わる。#SCROLL も効く（前の版の 'bm'・読み込んだ #BMSCROLL も同じ扱い）
   */
  scrollMode?: 'hb' | 'bm';
  /** グラデ（エディタの中だけで使う。.tja には書き込まない） */
  grads?: Grad[];
  /** 譜面分岐の区間（時刻の順。区間の中の普通譜面は notes・events にある） */
  branches?: EBranch[];
  /** BALLOONNOR・BALLOONEXP・BALLOONMAS で風船の打数を書く */
  balloonPaths?: boolean;
  /**
   * #END の位置（tick）。#END より後ろに書かれた音符があるときだけ。
   * その音符は、曲が終わった演出の後に流れてくる飾り（判定しない）
   */
  endTick?: number;
}

/** 分岐の 1 つの譜面（区間の中の音符と命令） */
export interface BranchPart {
  notes: ENote[];
  events: EEvent[];
}

/** 譜面分岐の区間 [start, end)（#BRANCHSTART の小節から） */
export interface EBranch {
  start: number;
  end: number;
  /** p = 精度（%）・r = 連打数・s = スコア */
  type: 'p' | 'r' | 's';
  /** 玄人譜面になる値 */
  x: number;
  /** 達人譜面になる値 */
  y: number;
  /** 区間の終わりに #BRANCHEND を書く */
  close: boolean;
  e: BranchPart;
  m: BranchPart;
}

/** 0 = 普通・1 = 玄人・2 = 達人 */
export type BranchNo = 0 | 1 | 2;

/** 強制分岐の条件（精度は 0〜100 なので、必ずその譜面になる値） */
export const FORCE_COND: Record<BranchNo, [number, number]> = { 0: [101, 101], 1: [-1, 101], 2: [-1, -2] };

/** 強制分岐ならその分岐先（そうでなければ null） */
export function forcedOf(b: Pick<EBranch, 'type' | 'x' | 'y'>): BranchNo | null {
  if (b.type !== 'p') return null;
  for (const k of [0, 1, 2] as const) if (b.x === FORCE_COND[k][0] && b.y === FORCE_COND[k][1]) return k;
  return null;
}

/** 分岐を直前で決めるために、#BRANCHSTART の前に入れるとても短い小節（#MEASURE 1/9999） */
export const PRE_MEASURE = { num: 1, den: 9999 } as const;

/** 直前で決める分岐か（#BRANCHSTART のすぐ前が、音符の無いとても短い小節）。その小節の #MEASURE を返す */
export function preMeasureOf(c: ECourse, b: EBranch): EEvent | undefined {
  const ev = c.events.find((e) => e.kind === 'measure' && e.num / e.den <= 1 / 1000 && e.tick < b.start && e.tick + measureTicks(e.num, e.den) === b.start);
  if (!ev) return undefined;
  if (c.notes.some((n) => n.tick >= ev.tick && n.tick < b.start)) return undefined;
  return ev;
}

/** tick が at 以上のもの（音符・命令・分岐の区間・グラデ・#END の位置）を d だけずらす */
export function shiftCourse(c: ECourse, at: number, d: number) {
  const mv = (t: number) => (t >= at ? t + d : t);
  const notes = (ns: ENote[]) => { for (const n of ns) { n.tick = mv(n.tick); if (n.endTick !== undefined) n.endTick = mv(n.endTick); } };
  notes(c.notes);
  for (const e of c.events) e.tick = mv(e.tick);
  for (const b of c.branches ?? []) {
    b.start = mv(b.start);
    if (Number.isFinite(b.end)) b.end = b.end > at || (b.end === at && b.start >= at) ? b.end + d : b.end;
    for (const part of [b.e, b.m]) { notes(part.notes); for (const e of part.events) e.tick = mv(e.tick); }
  }
  for (const g of c.grads ?? []) { g.start = mv(g.start); g.end = mv(g.end); }
  if (c.endTick !== undefined) c.endTick = mv(c.endTick);
}

/** 譜面の中の tick（音符・命令・分岐の区間・グラデ・#END の位置）を、mv で置き換える */
export function remapCourse(c: ECourse, mv: (t: number) => number) {
  const f = (t: number) => (Number.isFinite(t) ? mv(t) : t);
  const notes = (ns: ENote[]) => { for (const n of ns) { n.tick = f(n.tick); if (n.endTick !== undefined) n.endTick = f(n.endTick); } };
  notes(c.notes);
  for (const e of c.events) e.tick = f(e.tick);
  for (const b of c.branches ?? []) {
    b.start = f(b.start);
    b.end = f(b.end);
    for (const part of [b.e, b.m]) { notes(part.notes); for (const e of part.events) e.tick = f(e.tick); }
  }
  for (const g of c.grads ?? []) { g.start = f(g.start); g.end = f(g.end); }
  if (c.endTick !== undefined) c.endTick = f(c.endTick);
}

/** 分岐しても全部の譜面で同じにする命令（時間の流れ・小節線を出すか） */
export const SHARED_KINDS = new Set<EEvent['kind']>(['bpm', 'measure', 'delay', 'barline']);

/** start が tick 以上の、いちばん前の小節の番号（無ければ -1。小節は start の順に並んでいる） */
function measureFrom(ms: Measure[], tick: number): number {
  let lo = 0;
  let hi = ms.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ms[mid].start >= tick) hi = mid;
    else lo = mid + 1;
  }
  return lo < ms.length ? lo : -1;
}

/** その tick がどの区間か（区間は時刻の順に並んでいる。無ければ -1） */
function secOf(bs: EBranch[], tick: number): number {
  let lo = 0;
  let hi = bs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const b = bs[mid];
    if (tick < b.start) hi = mid - 1;
    else if (tick >= b.end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/**
 * その分岐で通したときの譜面（区間の外は共通、区間の中はその分岐の音符・命令。時間の流れは普通譜面のもの）。
 * 普通（0）・分岐なしは course そのもの。音符・命令は同じものを指す（写さない）
 */
export function branchPath(c: ECourse, k: BranchNo): ECourse {
  const bs = c.branches ?? [];
  if (!k || !bs.length) return c;
  const part = (b: EBranch) => (k === 1 ? b.e : b.m);
  // 共通の所と区間の所を、時刻の順のまま 1 回でつなぐ（並べ直さない）
  const notes: ENote[] = [];
  let bi = 0;
  for (const n of c.notes) {
    while (bi < bs.length && bs[bi].end <= n.tick) notes.push(...part(bs[bi++]).notes);
    if (bi < bs.length && n.tick >= bs[bi].start) continue;
    notes.push(n);
  }
  while (bi < bs.length) notes.push(...part(bs[bi++]).notes);
  const events = [...c.events.filter((e) => SHARED_KINDS.has(e.kind) || secOf(bs, e.tick) < 0), ...bs.flatMap((b) => part(b).events.filter((e) => !SHARED_KINDS.has(e.kind)))];
  const path: ECourse = { ...c, notes, events };
  delete path.branches;
  path.events.sort(eventCmp);
  return path;
}

/** branchPath で作った譜面の変更を、元の譜面（c）に書き戻す */
export function setBranchPath(c: ECourse, k: BranchNo, path: ECourse) {
  const bs = c.branches ?? [];
  if (!k || !bs.length || path === c) return;
  const ins = (t: number) => secOf(bs, t) >= 0;
  // 区間ごとに 1 回で分ける
  const pn: ENote[][] = bs.map(() => []);
  const pe: EEvent[][] = bs.map(() => []);
  const outN: ENote[] = [];
  for (const n of path.notes) {
    const i = secOf(bs, n.tick);
    if (i >= 0) pn[i].push(n);
    else outN.push(n);
  }
  for (const e of path.events) {
    if (SHARED_KINDS.has(e.kind)) continue;
    const i = secOf(bs, e.tick);
    if (i >= 0) pe[i].push(e);
  }
  bs.forEach((b, i) => {
    const part = k === 1 ? b.e : b.m;
    part.notes = pn[i];
    part.events = pe[i];
  });
  c.notes = [...c.notes.filter((n) => ins(n.tick)), ...outN];
  c.events = [...c.events.filter((e) => ins(e.tick) && !SHARED_KINDS.has(e.kind)), ...path.events.filter((e) => !ins(e.tick) || SHARED_KINDS.has(e.kind))];
  c.name = path.name;
  c.level = path.level;
  c.extra = path.extra;
  if (path.scrollMode) c.scrollMode = path.scrollMode;
  else delete c.scrollMode;
  c.grads = path.grads;
  sortCourse(c);
}

export interface EChart {
  title: string;
  subtitle: string;
  wave: string;
  bpm: number;
  offset: number;
  demoStart: number;
  /** 未対応のヘッダ（GENRE, SONGVOL など）をそのまま保持して書き出す */
  extra: [string, string][];
  courses: ECourse[];
  /**
   * 自分で書いた（読み込んだ）TJA のテキスト。コメント・空行・改行の位置を残すために持っておき、
   * 書き出すときは、これに譜面の変更だけを書き込む（tjaPatch.ts の tjaText）
   */
  source?: string;
  /** tick の決め方の版（TICK_VER。無ければ 1） */
  tv?: number;
}

export const COURSE_NAMES = ['Easy', 'Normal', 'Hard', 'Oni', 'Edit'] as const;

export function newCourse(name = 'Oni', level = 1): ECourse {
  return { name, level, notes: [], events: [], extra: [] };
}

export function newChart(title = '新しい譜面', bpm = 120): EChart {
  return {
    title,
    subtitle: '',
    wave: '',
    bpm,
    offset: 0,
    demoStart: 0,
    extra: [],
    courses: [newCourse('Oni', 1)],
    tv: TICK_VER,
  };
}

export const isLong = (t: NoteType) => t === 'roll' || t === 'bigRoll' || t === 'balloon';

const EVENT_ORDER: EventKind[] = ['section', 'measure', 'bpm', 'scroll', 'gogo', 'barline', 'delay', 'jpos', 'lyric', 'levelhold'];

/** #SCROLL の値（a、a+bi・a-bi・bi のような複素数も）を読む。i の部分は縦の速さ */
export function parseScroll(arg: string): { value: number; im: number } | null {
  const s = arg.replace(/\s+/g, '').toLowerCase();
  if (!s) return null;
  if (!s.endsWith('i')) {
    const v = Number(s);
    return Number.isFinite(v) ? { value: v, im: 0 } : null;
  }
  const body = s.slice(0, -1);
  // 実部と虚部の境目: 最後の + か -（先頭と、指数の e の直後は除く）
  let k = -1;
  for (let i = body.length - 1; i > 0; i--) if ((body[i] === '+' || body[i] === '-') && body[i - 1] !== 'e') { k = i; break; }
  const reS = k < 0 ? '' : body.slice(0, k);
  const imS = k < 0 ? body : body.slice(k);
  const re = reS === '' ? 0 : Number(reS);
  const im = imS === '' || imS === '+' ? 1 : imS === '-' ? -1 : Number(imS);
  return Number.isFinite(re) && Number.isFinite(im) ? { value: re, im } : null;
}

/** #SCROLL の値を文字にする（虚部があれば a+bi） */
export function scrollText(value: number, im = 0, digits = 6): string {
  const f = (v: number) => String(Number(v.toFixed(digits)));
  if (!im) return f(value);
  const a = Math.abs(im);
  return `${f(value)}${im < 0 ? '-' : '+'}${a === 1 ? '' : f(a)}i`;
}

const eventCmp = (a: EEvent, b: EEvent) => a.tick - b.tick || EVENT_ORDER.indexOf(a.kind) - EVENT_ORDER.indexOf(b.kind);

export function sortCourse(c: ECourse) {
  const ev = eventCmp;
  c.notes.sort((a, b) => a.tick - b.tick);
  c.events.sort(ev);
  if (c.branches) {
    c.branches.sort((a, b) => a.start - b.start);
    for (const b of c.branches) for (const p of [b.e, b.m]) { p.notes.sort((x, y) => x.tick - y.tick); p.events.sort(ev); }
  }
}

// ---------- 小節 ----------

export interface Measure {
  index: number;
  start: number;
  length: number; // tick
  num: number;
  den: number;
}

/**
 * とても短い小節（1/192 拍子より短い。#MEASURE 1/9999 など）の tick。
 * 本来の長さ（1/9999 なら 2.7 tick）では、小節の中の音符・命令が同じ tick に重なってしまうので、この長さで持つ
 */
export const TINY_TICKS = (TPB * 4) / 192;

/** 1 拍が tpb tick のときの、#MEASURE num/den の 1 小節の tick（整数。とても短い小節は 1/192 小節ぶん） */
const ticksFor = (tpb: number) => (num: number, den: number) => {
  const len = (tpb * 4 * num) / den;
  const tiny = (tpb * 4) / 192;
  return len < tiny ? tiny : Math.round(len);
};

/** #MEASURE num/den の 1 小節の tick（整数。とても短い小節は TINY_TICKS） */
export const measureTicks = ticksFor(TPB);

/** 小節の中の 1 拍の tick（とても短い小節では、本来の長さではなく持っている tick で数える） */
export const beatTicks = (m: Pick<Measure, 'length' | 'num'>) => m.length / m.num;

/**
 * tick の決め方の版
 * - 2: とても短い小節を 1/192 小節ぶんで持つ
 * - 3: 1 拍を 11531520 tick にした（前は 6720）。1 小節 = 2^10・3^2・5・7・11・13 tick なので、
 *      1000・512・1024・9・11・13 分割などもぴったり置け、細かい音符が同じ tick に重ならない
 */
export const TICK_VER = 3;

/**
 * 前の版の譜面を、今の tick に直す。保存してあった譜面を読み込むときに使う
 */
export function upgradeTicks<T extends EChart | null | undefined>(chart: T): T {
  if (!chart || (chart.tv ?? 1) >= TICK_VER) return chart;
  const v = chart.tv ?? 1;
  for (const c of chart.courses ?? []) {
    // 版 1: とても短い小節を本来の長さの数 tick で持っていた
    if (v < 2) remapCourse(c, measureMap(measureEvents(c.events), courseEnd(c), (n, d) => Math.max(1, Math.round((TPB_V2 * 4 * n) / d)), ticksFor(TPB_V2)));
    if (v < 3) remapCourse(c, ticksV2toV3(measureEvents(c.events), courseEnd(c), courseTicks(c)));
  }
  chart.tv = TICK_VER;
  return chart;
}

const measureEvents = (es: readonly { tick: number; kind: string }[]) =>
  (es.filter((e) => e.kind === 'measure') as unknown as { tick: number; num: number; den: number }[]).slice().sort((a, b) => a.tick - b.tick);

/** 譜面の中の tick を全部（音符・命令・分岐・グラデ・#END） */
function courseTicks(c: ECourse): number[] {
  const out: number[] = [];
  const notes = (ns: ENote[]) => { for (const n of ns) { out.push(n.tick); if (n.endTick !== undefined) out.push(n.endTick); } };
  notes(c.notes);
  for (const e of c.events) out.push(e.tick);
  for (const b of c.branches ?? []) {
    out.push(b.start, b.end);
    for (const part of [b.e, b.m]) { notes(part.notes); for (const e of part.events) out.push(e.tick); }
  }
  for (const g of c.grads ?? []) out.push(g.start, g.end);
  if (c.endTick !== undefined) out.push(c.endTick);
  return out.filter((t) => Number.isFinite(t));
}

/** 譜面の中でいちばん後ろの tick */
function courseEnd(c: ECourse) {
  let end = contentEnd(c);
  for (const g of c.grads ?? []) end = Math.max(end, g.end);
  if (c.endTick !== undefined) end = Math.max(end, c.endTick);
  for (const b of c.branches ?? []) {
    if (Number.isFinite(b.end)) end = Math.max(end, b.end);
    for (const part of [b.e, b.m]) {
      for (const n of part.notes) end = Math.max(end, n.endTick ?? n.tick);
      for (const e of part.events) end = Math.max(end, e.tick);
    }
  }
  for (const e of c.events) end = Math.max(end, e.tick);
  return end;
}

/**
 * 版 2 の tick → 版 3 の tick。
 * ms: 版 2 の #MEASURE（tick の順）、end: 版 2 でいちばん後ろの tick、ticks: 譜面の中の tick 全部。共同編集のレーンの変換にも使う。
 * 小節ごとに、版 2 の位置が「何文字中の何文字目」（.tja に書くときの分け方）だったかを求め、新しい tick ではその割合の所に置く。
 * こうすると、元のテキストを新しい tick で読み直したのと同じ位置になる（割り切れない 1/9 の小節なども）
 */
export function ticksV2toV3(ms: { tick: number; num: number; den: number }[], end: number, ticks: number[] = []) {
  return measureMap(ms, end, ticksFor(TPB_V2), measureTicks, ticks);
}

/** 小節の中の位置 rel が全部「k 文字目 = round(k × len ÷ d)」で表せる、いちばん小さい d（無ければ 0） */
function textDiv(len: number, rel: number[]) {
  if (!rel.length || len > 1e6) return 0;
  for (let d = 1; d <= len; d++) if (rel.every((p) => Math.round((Math.round((p * d) / len) * len) / d) === p)) return d;
  return 0;
}

/**
 * 小節の長さの決め方 oldT → newT で、tick を置き直す関数（ms は古い tick の #MEASURE。tick の順）。
 * ticks を渡すと、小節の中の位置を「何文字中の何文字目」で置き直す（渡さなければ長さの割合）
 */
function measureMap(ms: { tick: number; num: number; den: number }[], end: number, oldT: (n: number, d: number) => number, newT: (n: number, d: number) => number, ticks: number[] = []) {
  const os: number[] = [];
  const ol: number[] = [];
  const ns: number[] = [];
  const nl: number[] = [];
  let num = 4;
  let den = 4;
  let o = 0;
  let n = 0;
  let mi = 0;
  for (let i = 0; i < 1000000; i++) {
    while (mi < ms.length && ms[mi].tick <= o) { num = ms[mi].num; den = ms[mi].den; mi++; }
    os.push(o); ol.push(oldT(num, den)); ns.push(n); nl.push(newT(num, den));
    o += ol[i];
    n += nl[i];
    if (o > end) break;
  }
  const at = (t: number) => {
    let lo = 0;
    let hi = os.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (os[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  // 小節ごとの分け方
  const rels = new Map<number, Set<number>>();
  for (const t of ticks) {
    if (!(t > 0)) continue;
    const i = at(t);
    const r = t - os[i];
    if (r <= 0 || r >= ol[i]) continue;
    let set = rels.get(i);
    if (!set) rels.set(i, (set = new Set()));
    set.add(r);
  }
  const divs = new Map<number, number>();
  for (const [i, set] of rels) divs.set(i, textDiv(ol[i], [...set]));
  return (t: number) => {
    if (!(t > 0) || !Number.isFinite(t)) return t;
    const lo = at(t);
    const r = t - os[lo];
    const d = divs.get(lo) ?? 0;
    if (d) {
      const k = Math.round((r * d) / ol[lo]);
      if (Math.round((k * ol[lo]) / d) === r) return ns[lo] + Math.round((k * nl[lo]) / d);
    }
    return ns[lo] + Math.round((r * nl[lo]) / ol[lo]);
  };
}

/**
 * #MEASURE num/den の小節の中で、1 tick が本当は何 tick ぶんの長さか（本来の長さ ÷ 持っている長さ）。
 * tick は整数で持ち、とても短い小節は TINY_TICKS で持つので、#MEASURE 1/9999（本来 2.7 tick）は 140 tick になる。
 * 秒に直すときにこれを掛けて、本来の長さで計算する（極端に遅い・速い BPM でもずれないように）
 */
export const measureScale = (num: number, den: number) => (TPB * 4 * num) / den / measureTicks(num, den);

/** untilTick を含むところまでの小節一覧 */
export function measures(c: ECourse, untilTick: number): Measure[] {
  const ms = c.events.filter((e) => e.kind === 'measure') as Extract<EEvent, { kind: 'measure' }>[];
  const out: Measure[] = [];
  let num = 4;
  let den = 4;
  let start = 0;
  let mi = 0;
  for (let index = 0; ; index++) {
    while (mi < ms.length && ms[mi].tick <= start) {
      num = ms[mi].num;
      den = ms[mi].den;
      mi++;
    }
    const length = measureTicks(num, den);
    out.push({ index, start, length, num, den });
    start += length;
    if (start > untilTick) break;
    if (index > 100000) break; // 念のため
  }
  return out;
}

/**
 * 小節の途中にある #MEASURE を、それが効く次の小節の頭へ移した譜面を返す（同じ頭に重なれば後ろのものが残る）。
 * 小節の長さは小節の頭の #MEASURE で決まる（measures）ので、途中の #MEASURE は次の小節から効く。
 * .tja に書くと小節の途中（「000」の間）に #MEASURE が入り、ほかのシミュレータでずれるため、書く前にそろえる。
 * そろえる必要がなければ c をそのまま返す
 */
export function alignMeasures(c: ECourse): ECourse {
  const ev = c.events.filter((e) => e.kind === 'measure');
  if (!ev.length) return c;
  const last = Math.max(...ev.map((e) => e.tick));
  // measures は #MEASURE が位置の順に並んでいる前提（変更の直後は並んでいないことがある）
  const list = measures({ ...c, events: [...c.events].sort((a, b) => a.tick - b.tick) }, last);
  const tail = list[list.length - 1];
  const starts = [...list.map((m) => m.start), tail.start + tail.length];
  const headOf = (t: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] >= t) hi = mid;
      else lo = mid + 1;
    }
    return starts[lo];
  };
  const moved = new Map<EEvent, number>();
  for (const e of ev) { const h = headOf(e.tick); if (h !== e.tick) moved.set(e, h); }
  if (!moved.size) return c;
  // 同じ頭に来る #MEASURE は、元の位置がいちばん後ろのものだけ残す
  const keep = new Map<number, EEvent>();
  for (const e of [...ev].sort((a, b) => a.tick - b.tick)) keep.set(moved.get(e) ?? e.tick, e);
  const keepSet = new Set(keep.values());
  const events = c.events
    .filter((e) => e.kind !== 'measure' || keepSet.has(e))
    .map((e) => (moved.has(e) ? { ...e, tick: moved.get(e)! } : e));
  return { ...c, events };
}

export function measureAt(list: Measure[], tick: number): Measure {
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid].start <= tick) lo = mid;
    else hi = mid - 1;
  }
  return list[lo];
}

/** 曲の内容（ノーツ・イベント）の最後の tick */
export function contentEnd(c: ECourse): number {
  let end = 0;
  for (const n of c.notes) end = Math.max(end, n.endTick ?? n.tick);
  for (const e of c.events) end = Math.max(end, e.tick);
  for (const b of c.branches ?? []) {
    // 区間の終わり（#BRANCHEND の位置）まで小節を書く
    if (Number.isFinite(b.end)) end = Math.max(end, b.end - 1);
    for (const p of [b.e, b.m]) {
      for (const n of p.notes) end = Math.max(end, n.endTick ?? n.tick);
      for (const e of p.events) end = Math.max(end, e.tick);
    }
  }
  return end;
}

// ---------- 時間変換 ----------

interface Point {
  tick: number;
  time: number;
  bpm: number;
  /** この tick から先の、1 tick の本当の長さ（measureScale） */
  scale: number;
}

export class Timing {
  private readonly points: Point[] = [];

  constructor(chart: EChart, private readonly course: ECourse) {
    let time = 0 - chart.offset; // -chart.offset だと 0 のとき -0 になる
    let tick = 0;
    let bpm = chart.bpm > 0 ? chart.bpm : 120;
    let scale = 1;
    this.points.push({ tick: 0, time, bpm, scale });
    for (const e of course.events) {
      if (e.kind !== 'bpm' && e.kind !== 'delay' && e.kind !== 'measure') continue;
      time += ((e.tick - tick) * scale / TPB) * (60 / bpm);
      tick = e.tick;
      if (e.kind === 'bpm' && e.value > 0) bpm = e.value;
      if (e.kind === 'delay') time += e.value;
      if (e.kind === 'measure') scale = measureScale(e.num, e.den);
      this.points.push({ tick, time, bpm, scale });
    }
  }

  private pointAtTick(tick: number): Point {
    const p = this.points;
    let lo = 0;
    let hi = p.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (p[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    return p[lo];
  }

  tickToTime(tick: number): number {
    const p = this.pointAtTick(tick);
    return p.time + ((tick - p.tick) * p.scale / TPB) * (60 / p.bpm);
  }

  timeToTick(time: number): number {
    const p = this.points;
    let idx = 0;
    for (let i = 0; i < p.length; i++) if (p[i].time <= time) idx = i;
    const pt = p[idx];
    return pt.tick + ((time - pt.time) * pt.bpm * TPB) / 60 / pt.scale;
  }

  bpmAt(tick: number): number {
    return this.pointAtTick(tick).bpm;
  }

  /**
   * #SCROLL・ゴーゴー・小節線の値を引く表（命令の並びが変わったら作り直す）。
   * pm: 頭からその命令までの tick のいちばん大きい値。idx: 種類ごとの命令の番号（並び順）
   */
  private vals?: { ev: EEvent[]; n: number; pm: Float64Array; idx: Record<string, number[]> };
  private valTable() {
    const ev = this.course.events;
    const v = this.vals;
    if (v && v.ev === ev && v.n === ev.length) return v;
    const pm = new Float64Array(ev.length);
    const idx: Record<string, number[]> = { scroll: [], gogo: [], barline: [] };
    let m = -Infinity;
    ev.forEach((e, i) => {
      m = Math.max(m, e.tick);
      pm[i] = m;
      idx[e.kind]?.push(i);
    });
    return (this.vals = { ev, n: ev.length, pm, idx });
  }

  /**
   * tick の所で効いている命令（頭から順に見て、tick を越える命令の手前までで、その種類の最後のもの）。
   * 命令を 1 つずつ数えると、音符ごとに引くので長い譜面でとても重くなる。表を二分探索して引く
   */
  private lastValue<K extends 'scroll' | 'gogo' | 'barline'>(kind: K, tick: number) {
    const { ev, pm, idx } = this.valTable();
    // 頭から見て、初めて tick を越える命令の番号
    let lo = 0;
    let hi = pm.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pm[mid] > tick) hi = mid;
      else lo = mid + 1;
    }
    const stop = lo;
    // その手前の、この種類の最後の命令
    const xs = idx[kind];
    lo = 0;
    hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] < stop) lo = mid + 1;
      else hi = mid;
    }
    return (lo > 0 ? ev[xs[lo - 1]] : undefined) as Extract<EEvent, { kind: K }> | undefined;
  }

  scrollAt(tick: number) {
    return this.lastValue('scroll', tick)?.value ?? 1;
  }
  /** #SCROLL の虚部（縦の速さ） */
  scrollImAt(tick: number) {
    return this.lastValue('scroll', tick)?.im ?? 0;
  }
  gogoAt(tick: number) {
    return this.lastValue('gogo', tick)?.on ?? false;
  }
  barlineAt(tick: number) {
    return this.lastValue('barline', tick)?.on ?? true;
  }
}

/**
 * #HBSCROLL の拍の位置。tick → 拍の位置と、時刻 → 拍の位置の表を作る。
 * 拍の位置は BPM だけで決める（#SCROLL は入れない）。#SCROLL は、ふつうと同じく
 * 音符・小節線ごとの速さに掛ける（scrollAhead）ので、#BPMCHANGE が無ければふつうの流れ方と同じになる
 */
export function beatTable(chart: EChart, course: ECourse) {
  type P = { tick: number; time: number; beat: number; bpm: number; scale: number };
  let bpm = chart.bpm > 0 ? chart.bpm : 120;
  let p: P = { tick: 0, time: 0 - chart.offset, beat: 0, bpm, scale: 1 };
  const pts: P[] = [p];
  const time: BeatPoint[] = [{ time: p.time, beat: 0, rate: bpm / 60 }];
  for (const e of course.events) {
    if (e.kind !== 'bpm' && e.kind !== 'delay' && e.kind !== 'measure') continue;
    const dBeat = ((e.tick - p.tick) * p.scale) / TPB;
    const q: P = { ...p, tick: e.tick, time: p.time + dBeat * (60 / p.bpm), beat: p.beat + dBeat };
    if (e.kind === 'bpm' && e.value > 0) q.bpm = e.value;
    if (e.kind === 'measure') q.scale = measureScale(e.num, e.den);
    if (e.kind === 'delay') {
      // DELAY の間は止まる
      time.push({ time: q.time, beat: q.beat, rate: 0 });
      q.time += e.value;
    }
    time.push({ time: q.time, beat: q.beat, rate: q.bpm / 60 });
    pts.push(q);
    p = q;
  }
  const beatOf = (tick: number) => {
    let lo = 0;
    let hi = pts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (pts[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    const a = pts[lo];
    return a.beat + ((tick - a.tick) * a.scale) / TPB;
  };
  return { beatOf, points: time };
}

/** 編集用モデル → プレイ用（秒ベース）に変換。分岐があれば、全部の分岐の音符を入れて、区間と分岐の印を付ける */
export function toPlayable(chart: EChart, course: ECourse): Course {
  const bs = course.branches ?? [];
  if (!bs.length) return playOne(chart, course);
  sortCourse(course);
  const tagOf = (k: BranchNo) => (n: Note, tick: number) => {
    const i = secOf(bs, tick);
    if (i >= 0) { n.sec = i; n.br = k; }
  };
  const base = playOne(chart, course, tagOf(0));
  const paths = ([1, 2] as const).map((k) => ({ k, p: playOne(chart, branchPath(course, k), tagOf(k)) }));
  const notes = [...base.notes];
  for (const { p } of paths) for (const n of p.notes) if (n.sec !== undefined) notes.push(n);
  notes.sort((a, b) => a.time - b.time || (a.br ?? 0) - (b.br ?? 0));
  const t = new Timing(chart, course);
  const ms = measures(course, Math.max(0, ...bs.map((b) => b.start)));
  const branches = bs.map((b) => {
    const i = measureFrom(ms, b.start);
    const judgeTick = i > 0 ? ms[i - 1].start : b.start;
    // （直前で決める分岐は、前のとても短い小節の頭 = ほぼ #BRANCHSTART の位置で決まる）
    return { start: t.tickToTime(b.start), end: Number.isFinite(b.end) ? t.tickToTime(b.end) : Infinity, judge: t.tickToTime(judgeTick), type: b.type, x: b.x, y: b.y };
  });
  // #SECTION（どの分岐に書いてあっても）・#LEVELHOLD（分岐の中なら、その分岐にいるときだけ）
  const sections = new Set<number>();
  const holds: { time: number; br?: number }[] = [];
  ([0, 1, 2] as const).forEach((k) => {
    for (const e of branchPath(course, k).events) {
      const inSec = secOf(bs, e.tick) >= 0;
      if (e.kind === 'section') sections.add(t.tickToTime(e.tick));
      if (e.kind === 'levelhold' && (inSec || k === 0)) holds.push({ time: t.tickToTime(e.tick), ...(inSec ? { br: k } : {}) });
    }
  });
  return { ...base, notes, branches, sections: [...sections].sort((a, b) => a - b), holds: holds.sort((a, b) => a.time - b.time) };
}

/** 分岐の無い 1 本の譜面 → プレイ用 */
function playOne(chart: EChart, course: ECourse, tag?: (n: Note, tick: number) => void): Course {
  sortCourse(course);
  const t = new Timing(chart, course);
  const mode = course.scrollMode;
  const bt = mode ? beatTable(chart, course) : null;
  const notes: Note[] = course.notes.map((n) => {
    const note: Note = {
      type: n.type,
      time: t.tickToTime(n.tick),
      bpm: t.bpmAt(n.tick),
      scroll: t.scrollAt(n.tick),
      gogo: t.gogoAt(n.tick),
    };
    const im = t.scrollImAt(n.tick);
    if (im) note.scrollY = im;
    if (n.endTick !== undefined) note.endTime = t.tickToTime(n.endTick);
    if (n.type === 'balloon') note.hits = n.hits ?? 5;
    if (bt) {
      note.beat = bt.beatOf(n.tick);
      if (n.endTick !== undefined) note.endBeat = bt.beatOf(n.endTick);
    }
    tag?.(note, n.tick);
    if (course.endTick !== undefined && n.tick >= course.endTick) note.dummy = true;
    return note;
  });
  const bars: BarLine[] = [];
  const cEnd = contentEnd(course);
  // 小節の始まり（線を出さない小節も。動画用の画面の小節の番号・拍子）
  const meas: { time: number; num: number; den: number }[] = [];
  for (const m of measures(course, cEnd)) {
    if (m.start > cEnd) break;
    meas.push({ time: t.tickToTime(m.start), num: m.num, den: m.den });
  }
  // BPM・SCROLL の変わり目（動画用の画面）
  const params = [{ time: t.tickToTime(0), bpm: t.bpmAt(0), scroll: t.scrollAt(0) }];
  for (const e of [...course.events].sort((a, b) => a.tick - b.tick)) {
    if (e.kind !== 'bpm' && e.kind !== 'scroll') continue;
    const p = { time: t.tickToTime(e.tick), bpm: t.bpmAt(e.tick), scroll: t.scrollAt(e.tick) };
    const last = params[params.length - 1];
    if (last.time === p.time) params[params.length - 1] = p;
    else params.push(p);
  }
  // 譜面分岐を置いた小節（#BRANCHSTART のすぐ後の小節）の頭の小節線は黄色。
  // その線が #BARLINEOFF で隠れているときは黄色も出さない（OpenTaiko と同じ）
  const msAll = measures(course, cEnd);
  const brBar = new Set<number>();
  for (const b of course.branches ?? []) {
    const i = measureFrom(msAll, b.start);
    if (i >= 0) brBar.add(msAll[i].start);
  }
  for (const m of msAll) {
    if (m.start > cEnd) break;
    if (!t.barlineAt(m.start)) continue;
    // 分岐を直前で決めるとても短い小節の線は、すぐ後の分岐の線と重なるので出さない
    if (m.num / m.den <= 1 / 1000 && brBar.has(m.start + m.length)) continue;
    const im = t.scrollImAt(m.start);
    const br = brBar.has(m.start);
    bars.push({ time: t.tickToTime(m.start), bpm: t.bpmAt(m.start), scroll: t.scrollAt(m.start), ...(im ? { scrollY: im } : {}), ...(bt ? { beat: bt.beatOf(m.start) } : {}), ...(br ? { branch: true as const } : {}) });
  }
  // ゴーゴー区間は「直前に通過したノーツ」ではなくイベントの時刻で決める
  // （#GOGOEND の後しばらくノーツがなくても、その時刻で解除されるように）
  const gogo: [number, number][] = [];
  let from: number | null = null;
  for (const e of course.events) {
    if (e.kind !== 'gogo') continue;
    const time = t.tickToTime(e.tick);
    if (e.on && from === null) from = time;
    else if (!e.on && from !== null) {
      gogo.push([from, time]);
      from = null;
    }
  }
  if (from !== null) gogo.push([from, Infinity]);
  // 判定枠の移動（#JPOSSCROLL）
  const jpos: JposMove[] = [];
  for (const e of course.events) {
    if (e.kind !== 'jpos') continue;
    jpos.push({ start: t.tickToTime(e.tick), time: e.time, dx: (e.dir ? 1 : -1) * e.dist });
  }
  // 歌詞（#LYRIC）
  const lyrics = course.events.filter((e) => e.kind === 'lyric').map((e) => ({ time: t.tickToTime(e.tick), text: (e as { text: string }).text }));
  return {
    name: course.name, level: course.level, notes, bars, gogo, measures: meas, params,
    ...(course.endTick !== undefined ? { endTime: t.tickToTime(course.endTick) } : {}),
    ...(mode && bt ? { scrollMode: mode, beatPoints: bt.points } : {}),
    ...(jpos.length ? { jpos } : {}),
    ...(lyrics.length ? { lyrics } : {}),
  };
}
