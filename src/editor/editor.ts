import {
  alignMeasures, branchPath, remapCourse, forcedOf, SHARED_KINDS, measureAt, measureTicks, TINY_TICKS, preMeasureOf, PRE_MEASURE, shiftCourse, measures, newChart, newCourse, setBranchPath, sortCourse, Timing, TPB, contentEnd, isLong,
  type BranchNo, type BranchPart, type EBranch, type EChart, type ECourse, type EEvent, type ENote, type Measure,
} from '../chart/model';
import type { NoteType } from '../chart/types';
import type { AudioFile } from '../io/load';
import { applyGrad, applyGradBranches, gradMatches, markPins, markPinsBranches, type Grad } from './grad';
import { DelayLanes } from './delayLanes';
import { applySim, flipNotes, tileClip } from './gimmick';
import { applyStrobe, type StrobeOpts } from './strobe';

/** scroll = #SCROLL（1 か所をタップ×2 でその位置だけ、2 か所でグラデ）、bpm = #BPMCHANGE、measure = #MEASURE */
export type Tool = NoteType | 'erase' | 'gogo' | 'scroll' | 'bpm' | 'measure' | 'select';

/** 1拍あたりの分割数（Malody の 1/n 表記と同じ） */
/** グリッド: 1 小節（4/4、全音符）を何分割するか。1/16 なら 16 分音符 */
export const DIVISORS = [8, 12, 16, 24, 32, 48, 64];

export interface TapResult {
  message?: string;
  /** UI 側で設定を聞くグラデ（新しく作る範囲） */
  newGrad?: { start: number; end: number };
  /** UI 側で設定を変えるグラデ */
  editGrad?: Grad;
  /** UI 側で選ばせる、グラデの始点・終点（つなぎ目）の上のタップ（before = ここで終わるグラデ、after = ここから始まるグラデ） */
  gradPick?: { tick: number; before?: Grad; after?: Grad; inside?: Grad };
  /** 範囲を選び終えた */
  selected?: boolean;
  /** UI 側で値を聞く、1 か所の命令（#SCROLL / #BPMCHANGE / #MEASURE） */
  point?: { kind: 'scroll' | 'bpm' | 'measure'; tick: number };
}

/** 状態を持つ命令（範囲の頭と後ろで状態を合わせる） */
const STATE_KINDS = ['bpm', 'scroll', 'measure', 'gogo', 'barline'] as const;
type StateKind = (typeof STATE_KINDS)[number];
function sameState(a: EEvent, b: EEvent): boolean {
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return a.kind === b.kind && x.value === y.value && (x.im ?? 0) === (y.im ?? 0) && x.num === y.num && x.den === y.den && x.on === y.on;
}

/**
 * エディタの状態と編集操作。描画・DOM からは独立。
 * 変更はすべて mutate() を通すので Undo/Redo と自動保存が効く。
 */
export class Editor {
  chart: EChart;
  courseIndex = 0;
  audio: AudioFile | null = null;
  tool: Tool = 'don';
  /** 1 小節（4/4、全音符 = 4 拍）を何分割するか */
  divisor = 16;
  /** 連打・風船・ゴーゴーの始点（終点のタップ待ち） */
  pendingLong: number | null = null;
  timing!: Timing;
  /** 選んでいる範囲（選択ツール。両端を含む） */
  sel: { start: number; end: number } | null = null;
  /** コピーしたノーツ（範囲の始まりからの位置）と範囲の長さ。曲を替えても残る */
  clip: { notes: ENote[]; span: number; step?: number; events?: EEvent[] } | null = null;
  /** コピー・切り取りで命令（#MEASURE・#GOGOSTART など）も一緒に写すか */
  clipEvents = false;

  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private listeners = new Set<(structural: boolean) => void>();
  private measureCache: Measure[] = [];

  constructor(chart: EChart = newChart()) {
    this.chart = chart;
    this.refresh();
  }

  /** 譜面分岐: 編集している分岐（0 = 普通・1 = 玄人・2 = 達人） */
  branch: BranchNo = 0;
  /** 玄人・達人を編集しているときの、その分岐で通した譜面（変更は mutate のあとで書き戻す） */
  private path: { of: ECourse; k: BranchNo; c: ECourse } | null = null;

  /** 難易度の譜面そのもの（分岐の区間を持つ。区間の中の音符は普通譜面） */
  get mainCourse(): ECourse {
    return this.chart.courses[this.courseIndex];
  }

  /** 編集する譜面（玄人・達人を開いているときは、その分岐で通した譜面） */
  get course(): ECourse {
    const main = this.mainCourse;
    if (!this.branch || !main?.branches?.length) return main;
    const p = this.path;
    if (p && p.of === main && p.k === this.branch) return p.c;
    const c = branchPath(main, this.branch);
    this.path = { of: main, k: this.branch, c };
    return c;
  }

  /** 開く分岐を替える */
  setBranch(k: BranchNo) {
    if (this.branch === k) return;
    this.branch = k;
    this.path = null;
    this.pendingLong = null;
    this.emit(true);
  }

  onChange(fn: (structural: boolean) => void) {
    this.listeners.add(fn);
  }

  /** structural=true: 譜面の内容が変わった（保存対象） */
  emit(structural = false) {
    if (structural) { this.refresh(); this.version++; }
    for (const fn of this.listeners) fn(structural);
  }

  private refresh() {
    if (!this.chart.courses.length) this.chart.courses.push(newCourse());
    this.courseIndex = Math.min(this.courseIndex, this.chart.courses.length - 1);
    this.path = null;
    for (const c of this.chart.courses) sortCourse(c);
    this.timing = new Timing(this.chart, this.course);
    this.measureCache = [];
  }

  load(chart: EChart, audio: AudioFile | null, courseIndex?: number) {
    this.chart = chart;
    this.audio = audio;
    // 指定がなければ一番難しい（最後の）難易度を開く
    this.courseIndex = courseIndex ?? Math.max(0, chart.courses.length - 1);
    this.pendingLong = null;
    this.sel = null;
    this.undoStack = [];
    this.redoStack = [];
    this.emit(true);
  }

  // ---------- Undo / Redo ----------

  private snapshot() {
    // 元のテキスト（source）は大きいので写さない（戻したあとも今のテキストに変更を書き込めば合う）
    return JSON.stringify({ chart: { ...this.chart, source: undefined }, courseIndex: this.courseIndex });
  }

  private restore(s: string) {
    const o = JSON.parse(s) as { chart: EChart; courseIndex: number };
    if (this.chart.source) o.chart.source = this.chart.source;
    this.path = null;
    this.chart = o.chart;
    this.courseIndex = o.courseIndex;
    this.pendingLong = null;
    this.sel = null;
    this.emit(true);
  }

  mutate(fn: () => void) {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
    fn();
    // 小節の途中に残った #MEASURE は、それが効く次の小節の頭へ（.tja で小節の途中に書かないように）
    const al = alignMeasures(this.course);
    if (al !== this.course) this.course.events = al.events;
    // 玄人・達人の変更を、難易度の譜面に書き戻す
    const p = this.path;
    if (p) setBranchPath(p.of, p.k, p.c);
    this.path = null;
    this.applyGrads();
    this.emit(true);
  }

  // ---------- 譜面分岐 ----------

  /** 小節 [a, b) を分岐の区間にする（玄人・達人は普通譜面を写す）。重なる区間があれば作らない */
  addBranch(startTick: number, endTick: number): EBranch | null {
    const main = this.mainCourse;
    const ms = this.measuresUntil(endTick + 1);
    const a = measureAt(ms, startTick).start;
    const m2 = measureAt(ms, Math.max(startTick, endTick));
    const b = m2.start + m2.length;
    if ((main.branches ?? []).some((x) => x.start < b && a < x.end)) return null;
    let out: EBranch | null = null;
    this.mutate(() => {
      const c = this.mainCourse;
      const notes = c.notes.filter((n) => n.tick >= a && n.tick < b);
      const events = c.events.filter((e) => e.tick >= a && e.tick < b && !SHARED_KINDS.has(e.kind));
      const copy = () => ({ notes: notes.map((n) => ({ ...n })), events: events.map((e) => ({ ...e })) });
      out = { start: a, end: b, type: 'p', x: 60, y: 80, close: true, e: copy(), m: copy() };
      (c.branches ??= []).push(out);
      sortCourse(c);
    });
    return out;
  }

  /** 位置 tick の小節の頭（分岐を置く所） */
  branchHead(tick: number): number {
    return this.measureOf(Math.max(0, tick)).start;
  }

  /** その小節の頭から始まる分岐（直前で決める分岐は、前のとても短い小節の頭でも見つける） */
  branchAt(head: number): EBranch | undefined {
    const c = this.mainCourse;
    return (c.branches ?? []).find((b) => b.start === head || preMeasureOf(c, b)?.tick === head);
  }

  /**
   * 分岐を直前で決めるときは、前のとても短い小節の線を出さない（すぐ後の分岐の黄色の線と重なるので）:
   * 短い小節に #BARLINEOFF、分岐の小節に #BARLINEON（もともと線を出していたときだけ）
   */
  private syncPreBarline(c: ECourse, b: EBranch) {
    const pre = preMeasureOf(c, b);
    if (!pre) return;
    const off = c.events.find((e) => e.kind === 'barline' && e.tick === pre.tick && !e.on);
    if (off) return;
    // 短い小節の前で線を出していたか
    let shown = true;
    let at = -1;
    for (const e of c.events) if (e.kind === 'barline' && e.tick < pre.tick && e.tick >= at) { shown = e.on; at = e.tick; }
    c.events.push({ tick: pre.tick, kind: 'barline', on: false });
    if (shown && !c.events.some((e) => e.kind === 'barline' && e.tick === b.start)) c.events.push({ tick: b.start, kind: 'barline', on: true });
  }

  /** 直前で決めるための短い小節で入れた #BARLINEOFF / #BARLINEON を外す */
  private dropPreBarline(c: ECourse, b: EBranch, pre: EEvent) {
    const off = c.events.find((e) => e.kind === 'barline' && e.tick === pre.tick && !e.on);
    if (!off) return;
    const on = c.events.find((e) => e.kind === 'barline' && e.tick === b.start && e.on);
    c.events = c.events.filter((e) => e !== off && e !== on);
  }

  /**
   * 分岐を置く・変える（単体の #SCROLL のように、始まりの位置だけで決める）。
   * - 強制分岐: 区間を持たない（#BRANCHSTART のすぐ後に #BRANCHEND）
   * - 条件の分岐: 次の分岐の始まり（無ければ譜面の終わり）までを区間にする。玄人・達人は普通譜面を写す
   *   （ほかの区間の途中に置いたら、その区間はそこで終わり、後ろの部分は新しい区間に移す）
   * - pre: 直前で決める（#BRANCHSTART の前に #MEASURE 1/9999 のとても短い小節を入れる）
   */
  placeBranch(at: number, cfg: { type: EBranch['type']; x: number; y: number; pre: boolean }, old?: EBranch): EBranch | null {
    let out: EBranch | null = null;
    this.mutate(() => {
      this.path = null;
      const c = this.mainCourse;
      const list = (c.branches ??= []);
      let b = old && list.includes(old) ? old : undefined;
      // 直前で決めるかどうか（とても短い小節を足す・外す）
      const curPre = b ? preMeasureOf(c, b) : undefined;
      let start = b ? b.start : at;
      if (cfg.pre && !curPre) {
        const L = measureTicks(PRE_MEASURE.num, PRE_MEASURE.den);
        const m = this.measureOfIn(c, start);
        shiftCourse(c, start, L);
        if (!c.events.some((e) => e.kind === 'measure' && e.tick === start + L)) c.events.push({ tick: start + L, kind: 'measure', num: m.num, den: m.den });
        c.events.push({ tick: start, kind: 'measure', ...PRE_MEASURE });
        if (b && b.start !== start + L) b.start = start + L; // （shiftCourse で動いている）
        start += L;
      } else if (!cfg.pre && curPre) {
        const L = start - curPre.tick;
        if (b) this.dropPreBarline(c, b, curPre);
        c.events = c.events.filter((e) => e !== curPre);
        shiftCourse(c, start, -L);
        start -= L;
        // 元に戻す #MEASURE が、前と同じ拍子なら要らない
        const back = c.events.find((e) => e.kind === 'measure' && e.tick === start);
        if (back && back.kind === 'measure') {
          const before = this.measureOfIn({ ...c, events: c.events.filter((e) => e !== back) }, start);
          if (before.num === back.num && before.den === back.den) c.events = c.events.filter((e) => e !== back);
        }
      }
      sortCourse(c);
      const forced = forcedOf(cfg) !== null;
      // 区間の終わり（強制分岐は区間なし）
      const nextStart = Math.min(...list.filter((x) => x !== b && x.start > start).map((x) => preMeasureOf(c, x)?.tick ?? x.start), Infinity);
      const ce = Math.max(contentEnd(c), start);
      const lastM = this.measureOfIn(c, ce);
      const end = forced ? start : Math.min(nextStart, Math.max(start + 1, lastM.start + lastM.length));
      const copyN = (a: number, z: number) => ({
        notes: c.notes.filter((n) => n.tick >= a && n.tick < z).map((n) => ({ ...n })),
        events: c.events.filter((e) => e.tick >= a && e.tick < z && !SHARED_KINDS.has(e.kind)).map((e) => ({ ...e })),
      });
      if (!b) {
        // ほかの区間の途中なら、その区間をここで終わらせる（後ろの部分は新しい区間へ）
        const host = list.find((x) => x.start < start && start < x.end);
        let e = copyN(start, end);
        let m = copyN(start, end);
        if (host) {
          const cut = (part: BranchPart) => {
            const moved = { notes: part.notes.filter((n) => n.tick >= start && n.tick < end), events: part.events.filter((x) => x.tick >= start && x.tick < end) };
            part.notes = part.notes.filter((n) => n.tick < start);
            part.events = part.events.filter((x) => x.tick < start);
            return moved;
          };
          const he = cut(host.e);
          const hm = cut(host.m);
          if (!forced) { e = he; m = hm; }
          host.end = start;
        }
        b = { start, end, type: cfg.type, x: cfg.x, y: cfg.y, close: true, e: forced ? { notes: [], events: [] } : e, m: forced ? { notes: [], events: [] } : m };
        list.push(b);
      } else {
        b.type = cfg.type;
        b.x = cfg.x;
        b.y = cfg.y;
        b.start = start;
        if (forced && b.end > b.start) {
          // 強制分岐にした: 区間を外す（普通譜面を残す）
          b.e = { notes: [], events: [] };
          b.m = { notes: [], events: [] };
          b.end = b.start;
          b.close = true;
        } else if (!forced && b.end <= b.start) {
          b.end = end;
          b.e = copyN(start, end);
          b.m = copyN(start, end);
          b.close = true;
        }
      }
      this.syncPreBarline(c, b);
      list.sort((p, q) => p.start - q.start || p.end - q.end);
      sortCourse(c);
      out = b;
    });
    this.path = null;
    this.emit(true);
    return out;
  }

  /** 譜面 c での tick の小節 */
  private measureOfIn(c: ECourse, tick: number): Measure {
    return measureAt(measures(c, tick + 1), tick);
  }

  /** 区間を消す（その区間は、開いている分岐の譜面を残す） */
  removeBranch(b: EBranch) {
    this.mutate(() => {
      const c = this.mainCourse;
      const k = this.branch;
      if (k) {
        const part = k === 1 ? b.e : b.m;
        c.notes = [...c.notes.filter((n) => n.tick < b.start || n.tick >= b.end), ...part.notes];
        c.events = [...c.events.filter((e) => e.tick < b.start || e.tick >= b.end || e.kind === 'bpm' || e.kind === 'measure' || e.kind === 'delay'), ...part.events];
      }
      c.branches = (c.branches ?? []).filter((x) => x !== b);
      if (!c.branches.length) delete c.branches;
      // 直前で決めるための短い小節も外す
      const pre = preMeasureOf(c, b);
      if (pre) {
        const L = b.start - pre.tick;
        this.dropPreBarline(c, b, pre);
        c.events = c.events.filter((e) => e !== pre);
        shiftCourse(c, b.start, -L);
        const back = c.events.find((e) => e.kind === 'measure' && e.tick === pre.tick);
        if (back && back.kind === 'measure') {
          const before = this.measureOfIn({ ...c, events: c.events.filter((e) => e !== back) }, pre.tick);
          if (before.num === back.num && before.den === back.den) c.events = c.events.filter((e) => e !== back);
        }
      }
      sortCourse(c);
    });
    this.path = null;
  }

  /** 区間の条件を変える */
  setBranchCond(b: EBranch, type: EBranch['type'], x: number, y: number) {
    this.mutate(() => {
      const t = (this.mainCourse.branches ?? []).find((q) => q.start === b.start) ?? b;
      t.type = type;
      t.x = x;
      t.y = y;
    });
  }

  /** グラデの範囲の #SCROLL を置き直す（範囲の中の音符が増えたり減ったりしても、値が合うように） */
  private applyGrads() {
    for (const c of this.chart.courses) {
      if (!c.grads?.length) continue;
      sortCourse(c);
      setGradHoles(this.chart, c);
      for (const g of c.grads) {
        applyGrad(c, g, this.chart.bpm);
        applyGradBranches(c, g, this.chart.bpm);
      }
    }
  }

  /** 範囲 [start, end) のうち、#DELAY で重なって始点・終点とは別の段に出ている所 */
  rowHoles(start: number, end: number): [number, number][] {
    return new DelayLanes(this.course, this.timing).holes(start, end);
  }

  /**
   * 譜面全体を差し替える（TJA のテキストを書き換えたとき）。
   * pushUndo = false のときは元に戻すの記録を増やさない（入力中の自動反映は、書き始めの 1 回だけ記録する）
   */
  replaceChart(chart: EChart, pushUndo = true) {
    const apply = () => {
      const name = this.chart.courses[this.courseIndex]?.name;
      // グラデは .tja に書かないので、前の譜面から引き継ぐ。#SCROLL がグラデのとおりに残っているものだけ
      for (const c of chart.courses) {
        const old = this.chart.courses.find((o) => o.name === c.name);
        if (!old?.grads?.length) continue;
        sortCourse(c);
        const lanes = new DelayLanes(c, new Timing(chart, c));
        const holed = old.grads.map((g) => withHoles(g, lanes));
        const keep = holed.filter((g) => gradMatches(c, g, chart.bpm, !holed.some((o) => o !== g && o.start === g.end)));
        if (keep.length) c.grads = keep.map((g) => ({ ...g }));
        for (const g of c.grads ?? []) {
          const checkEnd = !c.grads!.some((o) => o !== g && o.start === g.end);
          markPins(c, g, chart.bpm, checkEnd);
          markPinsBranches(c, g, chart.bpm, checkEnd);
        }
      }
      this.chart = chart;
      const i = chart.courses.findIndex((c) => c.name === name);
      this.courseIndex = i >= 0 ? i : Math.max(0, Math.min(this.courseIndex, chart.courses.length - 1));
      this.pendingLong = null;
    };
    if (pushUndo) this.mutate(apply);
    else {
      apply();
      this.emit(true);
    }
  }

  get canUndo() { return this.undoStack.length > 0; }
  /** 譜面が変わるたびに増える数（描き直しの目印） */
  get undoCount() { return this.version; }
  private version = 0;
  get canRedo() { return this.redoStack.length > 0; }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snapshot());
    this.restore(s);
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snapshot());
    this.restore(s);
  }

  // ---------- 小節・スナップ ----------

  measuresUntil(tick: number): Measure[] {
    const last = this.measureCache[this.measureCache.length - 1];
    if (!last || last.start + last.length <= tick) {
      this.measureCache = measures(this.course, Math.max(tick, contentEnd(this.course)) + TPB * 64);
    }
    return this.measureCache;
  }

  measureOf(tick: number): Measure {
    return measureAt(this.measuresUntil(Math.max(0, tick)), Math.max(0, tick));
  }

  /** グリッドの間隔（tick）。13 分割のように割り切れないときは小数（置く位置は snap で整数に丸める） */
  get step() {
    return (TPB * 4) / this.divisor;
  }

  snap(tick: number): number {
    if (tick <= 0) return 0;
    return this.snapFree(tick);
  }

  /** 判定枠の位置用: 曲の頭より前（1 小節ぶん）も、同じ間隔のグリッドに寄せる */
  snapView(tick: number): number {
    if (tick >= 0) return this.snapFree(tick);
    const step = this.step;
    return Math.max(this.minPos, Math.round(Math.round(tick / step) * step));
  }

  /**
   * 判定枠を動かせる一番前: 音源の頭（0 秒）より 1 小節ほど前。
   * 1 小節目の長さで後ろへ小節を並べた位置にそろえるので、OFFSET は変わらない（少なくとも 1 小節目の 1 つ前の小節までは戻れる）
   */
  get minPos() {
    const len = this.measureOf(0).length;
    const audioStart = this.timing.timeToTick(0);
    return Math.min(-len, (Math.floor(audioStart / len) - 1) * len);
  }

  private snapFree(tick: number): number {
    const m = this.measureOf(tick);
    const step = this.step;
    // 小節の長さで割り切れない間隔のとき、小節の終わりを越えたら次の小節の頭に
    return Math.max(0, m.start + Math.min(m.length, Math.round(Math.round((tick - m.start) / step) * step)));
  }

  /** 「小節 3 ・ 2.5拍」のような表示 */
  label(tick: number): string {
    const m = this.measureOf(tick);
    const beat = (tick - m.start) / TPB + 1;
    return `${m.index + 1}小節 ${Number(beat.toFixed(3))}拍`;
  }

  // ---------- ノーツ ----------

  private noteAt(tick: number) {
    return this.course.notes.find((n) => n.tick === tick);
  }

  /** tick が連打・風船の途中〜終点にあるならそのノーツ */
  private longCovering(tick: number) {
    return this.course.notes.find(
      (n) => n.endTick !== undefined && n.tick < tick && tick <= n.endTick,
    );
  }

  private remove(n: ENote) {
    const i = this.course.notes.indexOf(n);
    if (i >= 0) this.course.notes.splice(i, 1);
  }

  /**
   * グリッドに乗っていないノーツ（グリッドを変えた後など）のうち、タップした位置に一番近いもの。
   * tol（tick）以内で、グリッドの点よりもそのノーツの方が近いときだけ
   */
  private offGridNear(rawTick: number, tol: number) {
    const tick = this.snap(rawTick);
    let best: ENote | undefined;
    let bd = Infinity;
    for (const n of this.course.notes) {
      const d = Math.abs(n.tick - rawTick);
      if (d > tol || d > Math.abs(tick - rawTick) + 1 || this.snap(n.tick) === n.tick) continue;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  tap(rawTick: number, tol = 0): TapResult {
    const tick = this.snap(rawTick);
    const tool = this.tool;
    // グリッドから外れたノーツが、グリッドの点より近くにあればそちらを優先
    const exact = this.offGridNear(rawTick, tol) ?? this.noteAt(tick);
    const covering = this.longCovering(tick);

    if (tool === 'select') return this.tapSelect(tick, exact);
    if (tool === 'gogo') return this.tapGogo(tick);
    if (tool === 'scroll') return this.tapScroll(tick);
    if (tool === 'bpm') return { point: { kind: 'bpm', tick } };
    if (tool === 'measure') return { point: { kind: 'measure', tick: this.measureTapTick(rawTick, tick, tol) } };

    // 置いてあるノーツ（連打・風船はその範囲のどこでも）をタップしたら、選んでいる音符に関係なく消す
    // （風船の打数は長押しで変える）
    const target = exact ?? covering;
    if (this.pendingLong === null && target) {
      this.mutate(() => this.remove(target));
      return {};
    }
    if (tool === 'erase') return {};

    if (!isLong(tool)) {
      this.mutate(() => this.course.notes.push({ tick, type: tool }));
      return {};
    }

    // 連打・風船
    if (this.pendingLong === null) {
      this.pendingLong = tick;
      this.emit();
      return { message: '終点' };
    }

    const a = this.pendingLong;
    this.pendingLong = null;
    if (tick === a) {
      this.emit();
      return { message: '取り消しました' };
    }
    const start = Math.min(a, tick);
    const end = Math.max(a, tick);
    this.mutate(() => {
      // 範囲内のノーツと重なる連打を消す
      this.course.notes = this.course.notes.filter((n) => {
        const nEnd = n.endTick ?? n.tick;
        return nEnd < start || n.tick > end;
      });
      const note: ENote = { tick: start, type: tool, endTick: end };
      if (tool === 'balloon') note.hits = this.balloonHits(start, end);
      this.course.notes.push(note);
    });
    return {};
  }

  // ---------- 範囲の選択・コピー・貼り付け ----------

  /** 選択: 始点と終点をタップして範囲を選ぶ。始点と同じ位置をもう一度タップすると、その位置だけ */
  private tapSelect(tick: number, exact?: ENote): TapResult {
    if (this.pendingLong === null) {
      this.sel = null;
      this.pendingLong = exact ? exact.tick : tick;
      this.emit();
      return { message: '終点' };
    }
    const a = this.pendingLong;
    const b = exact ? exact.tick : tick;
    this.pendingLong = null;
    this.sel = { start: Math.min(a, b), end: Math.max(a, b) };
    this.emit();
    return { selected: true };
  }

  /** 選んでいる範囲のノーツ（始点が範囲の中にあるもの） */
  selectedNotes(): ENote[] {
    const s = this.sel;
    if (!s) return [];
    return this.course.notes.filter((n) => n.tick >= s.start && n.tick <= s.end);
  }

  clearSelection() {
    this.sel = null;
    if (this.tool === 'select') this.pendingLong = null;
    this.emit();
  }

  /** 範囲 [a, b) の命令（a === b のときはその位置の命令） */
  private eventsIn(a: number, b: number): EEvent[] {
    return this.course.events.filter((e) => (a === b ? e.tick === a : e.tick >= a && e.tick < b));
  }

  /** tick の時点（before = true なら tick の直前）の状態を表す命令（tick は 0） */
  private stateAt(kind: StateKind, tick: number, before = false): EEvent {
    if (before && tick <= 0) {
      const d: Record<StateKind, EEvent> = {
        bpm: { tick: 0, kind: 'bpm', value: this.chart.bpm },
        scroll: { tick: 0, kind: 'scroll', value: 1 },
        measure: { tick: 0, kind: 'measure', num: 4, den: 4 },
        gogo: { tick: 0, kind: 'gogo', on: false },
        barline: { tick: 0, kind: 'barline', on: true },
      };
      return d[kind];
    }
    const t = before ? tick - 1 : tick;
    if (kind === 'bpm') return { tick: 0, kind: 'bpm', value: this.timing.bpmAt(t) };
    if (kind === 'measure') {
      const m = this.measureOf(t);
      return { tick: 0, kind: 'measure', num: m.num, den: m.den };
    }
    let last: EEvent | undefined;
    for (const e of this.course.events) if (e.kind === kind && e.tick <= t) last = e;
    if (kind === 'scroll') {
      const v = last as Extract<EEvent, { kind: 'scroll' }> | undefined;
      return { tick: 0, kind: 'scroll', value: v?.value ?? 1, ...(v?.im ? { im: v.im } : {}) };
    }
    const on = (last as { on?: boolean } | undefined)?.on;
    return kind === 'gogo' ? { tick: 0, kind: 'gogo', on: on ?? false } : { tick: 0, kind: 'barline', on: on ?? true };
  }

  /**
   * 範囲 [a, b) の命令を消して、代わりに list（tick は a からの位置）を置く。
   * 範囲の後ろ（b から先）の状態（BPM・ゴーゴーなど）は元のままになるように、b に戻す命令を足す
   */
  private replaceEvents(a: number, b: number, list: EEvent[]) {
    const after = STATE_KINDS.map((k) => this.stateAt(k, b));
    const atB = new Set(this.course.events.filter((e) => e.tick === b).map((e) => e.kind));
    const before = STATE_KINDS.map((k) => this.stateAt(k, a, true));
    const c = this.course;
    c.events = c.events.filter((e) => !(a === b ? e.tick === a : e.tick >= a && e.tick < b));
    // 範囲の頭の状態の命令は、すぐ前と同じなら置かない
    const add = list.filter((e) => !(e.tick === 0 && (e as { head?: boolean }).head && sameState(e, before[STATE_KINDS.indexOf(e.kind as StateKind)])))
      .map((e) => { const x = { ...e, tick: e.tick + a } as EEvent & { head?: boolean }; delete x.head; return x as EEvent; });
    c.events.push(...add);
    // 範囲の終わりの状態（置いた命令のあと）と、元の b の状態が違えば戻す
    if (b > a) {
      STATE_KINDS.forEach((k, i) => {
        if (atB.has(k)) return;
        const last = [...add].reverse().find((e) => e.kind === k);
        const now = last ?? before[i];
        if (!sameState(now, after[i])) c.events.push({ ...after[i], tick: b });
      });
    }
  }

  /** 選んでいる範囲をコピーする（コピーした数を返す） */
  copySelection(): number {
    const s = this.sel;
    if (!s) return 0;
    const notes = this.selectedNotes().map((n) => {
      const c: ENote = { ...n, tick: n.tick - s.start };
      if (n.endTick !== undefined) c.endTick = n.endTick - s.start;
      return c;
    });
    this.clip = { notes, span: s.end - s.start, step: this.step };
    if (this.clipEvents) {
      const inRange = this.eventsIn(s.start, s.end);
      const events: EEvent[] = inRange.map((e) => { const c = { ...e, tick: e.tick - s.start } as EEvent & { pin?: boolean }; delete c.pin; return c; });
      // 範囲の頭の状態（ゴーゴーの途中から選んだときなど）も写す
      for (const k of STATE_KINDS) {
        if (!inRange.some((e) => e.kind === k && e.tick === s.start)) events.unshift({ ...this.stateAt(k, s.start), head: true } as unknown as EEvent);
      }
      this.clip.events = events;
    }
    return notes.length;
  }

  /** あべこべ: 選んでいる範囲のドン⇔カッ（大きい音符も）を入れ替える */
  flipSelection(): number {
    const s = this.sel;
    if (!s || !this.selectedNotes().some((n) => n.type === 'don' || n.type === 'ka' || n.type === 'bigDon' || n.type === 'bigKa')) return 0;
    let n = 0;
    this.mutate(() => { n = flipNotes(this.course, s.start, s.end); });
    return n;
  }

  /** 同時出現: 選んでいる範囲に #SCROLL を置く */
  simSelection(digits: number): number {
    const s = this.sel;
    if (!s) return 0;
    let n = 0;
    this.mutate(() => { n = applySim(this.course, s.start, s.end, this.chart.bpm, digits); });
    return n;
  }

  /** ストロボ: 選んでいる範囲に置く（分岐の譜面も、難易度の譜面そのものにまとめて置く） */
  strobeSelection(o: StrobeOpts): { delay: boolean; frames: number } | null {
    const s = this.sel;
    if (!s) return null;
    let r: { delay: boolean; frames: number } | null = null;
    this.mutate(() => {
      this.path = null;
      r = applyStrobe(this.mainCourse, s.start, s.end, this.chart.bpm, o);
    });
    return r;
  }

  /** 敷き詰め: コピーした範囲を、選んでいる範囲に繰り返して置く */
  fillSelection(fill: 'replace' | 'empty'): number {
    const s = this.sel;
    const clip = this.clip;
    if (!s || !clip) return 0;
    let n = 0;
    this.mutate(() => { n = tileClip(this.course, s.start, s.end, clip, fill); });
    return n;
  }

  /** 選んでいる範囲のノーツを消す */
  deleteSelection(): number {
    const list = this.selectedNotes();
    if (!list.length) return 0;
    this.mutate(() => { this.course.notes = this.course.notes.filter((n) => !list.includes(n)); });
    return list.length;
  }

  cutSelection(): number {
    const n = this.copySelection();
    const s = this.sel;
    if (this.clipEvents && s) {
      const list = this.selectedNotes();
      this.mutate(() => {
        this.course.notes = this.course.notes.filter((x) => !list.includes(x));
        this.replaceEvents(s.start, s.end, []);
      });
      return n;
    }
    this.deleteSelection();
    return n;
  }

  /** コピーしたノーツを at から貼り付ける（その範囲にあったノーツは置き換える）。貼った範囲を選んだ状態にする */
  paste(at: number): number {
    const clip = this.clip;
    if (!clip) return 0;
    const start = Math.max(0, at);
    const end = start + clip.span;
    const added = clip.notes.map((n) => {
      const c: ENote = { ...n, tick: n.tick + start };
      if (n.endTick !== undefined) c.endTick = n.endTick + start;
      return c;
    });
    const lastEnd = Math.max(end, ...added.map((n) => n.endTick ?? n.tick));
    this.mutate(() => {
      // 貼る範囲にかかるノーツ（連打の途中も）を消してから置く
      this.course.notes = this.course.notes.filter((n) => {
        const nEnd = n.endTick ?? n.tick;
        return nEnd < start || n.tick > lastEnd;
      });
      this.course.notes.push(...added);
      if (clip.events) this.replaceEvents(start, end, clip.events);
    });
    this.sel = { start, end };
    this.emit();
    return added.length;
  }

  /** ゴーゴータイムの区間 [始まり, 終わり]（終わりがなければ Infinity） */
  gogoRanges(): [number, number][] {
    const ranges: [number, number][] = [];
    let from: number | null = null;
    for (const e of this.course.events) {
      if (e.kind !== 'gogo') continue;
      if (e.on && from === null) from = e.tick;
      if (!e.on && from !== null) { ranges.push([from, e.tick]); from = null; }
    }
    if (from !== null) ranges.push([from, Infinity]);
    return ranges;
  }

  /** ゴーゴー: 始点と終点をタップして区間を作る。区間の中をタップするとその区間を消す */
  private tapGogo(tick: number): TapResult {
    const ranges = this.gogoRanges();
    if (this.pendingLong === null) {
      const hit = ranges.find(([a, b]) => tick >= a && tick < b);
      if (hit) {
        this.mutate(() => {
          this.course.events = this.course.events.filter(
            (e) => !(e.kind === 'gogo' && e.tick >= hit[0] && (hit[1] === Infinity || e.tick <= hit[1])),
          );
        });
        return { message: 'ゴーゴーを消しました' };
      }
      this.pendingLong = tick;
      this.emit();
      return { message: 'ゴーゴー終点' };
    }
    const p = this.pendingLong;
    this.pendingLong = null;
    if (tick === p) {
      this.emit();
      return { message: '取り消しました' };
    }
    let start = Math.min(p, tick);
    let end = Math.max(p, tick);
    // 重なる・つながる区間はひとつにまとめる
    for (const [a, b] of ranges) {
      if (a <= end && b >= start) {
        start = Math.min(start, a);
        end = Math.max(end, b === Infinity ? end : b);
      }
    }
    // #DELAY で重なって別の段に出ている所はゴーゴーにしない（そこで止めて、戻ったらまた始める）
    const holes = this.rowHoles(start, end);
    this.mutate(() => {
      this.course.events = this.course.events.filter((e) => !(e.kind === 'gogo' && e.tick >= start && e.tick <= end));
      this.course.events.push({ tick: start, kind: 'gogo', on: true });
      for (const [a, b] of holes) {
        this.course.events.push({ tick: a, kind: 'gogo', on: false });
        if (b < end) this.course.events.push({ tick: b, kind: 'gogo', on: true });
      }
      this.course.events.push({ tick: end, kind: 'gogo', on: false });
    });
    return {};
  }

  /** その位置を含むグラデ */
  gradAt(tick: number): Grad | undefined {
    return this.course.grads?.find((g) => tick >= g.start && tick <= g.end);
  }

  /**
   * SCROLL: 同じ位置を 2 回タップするとその位置の #SCROLL（値は UI 側で聞く）、
   * 別の位置をタップするとその間をグラデにする。グラデの中をタップするとグラデの設定を開く
   */
  private tapScroll(tick: number): TapResult {
    if (this.pendingLong === null) {
      // グラデの始点・終点の上: どのグラデを開くか、ここから新しく作るかを UI で選ばせる
      // （そのまま開くと、終点から次のグラデを作れず、つなぎ目では後ろのグラデを開けない）
      const before = this.course.grads?.find((g) => g.end === tick);
      const after = this.course.grads?.find((g) => g.start === tick);
      if (before || after) return { gradPick: { tick, before, after } };
      // グラデの中: グラデを開くか、そこに単体の #SCROLL を置くかを UI で選ばせる
      const g = this.gradAt(tick);
      if (g) return { gradPick: { tick, inside: g } };
      this.pendingLong = tick;
      this.emit();
      return {};
    }
    const p = this.pendingLong;
    this.pendingLong = null;
    this.emit();
    if (tick === p) return { point: { kind: 'scroll', tick } };
    return { newGrad: { start: Math.min(p, tick), end: Math.max(p, tick) } };
  }

  /** SCROLL・グラデの始点をここに決めて、次のタップを待つ（つなぎ目から新しいグラデを作るとき） */
  startScrollAt(tick: number) {
    this.pendingLong = tick;
    this.emit();
  }

  /** その位置・種類の命令 */
  eventAt(kind: 'scroll' | 'bpm' | 'measure' | 'lyric', tick: number): EEvent | undefined {
    return this.course.events.find((e) => e.kind === kind && e.tick === tick);
  }

  /** グラデを追加・変更する（old を渡すと置き換え）。重なる別のグラデは外す（その #SCROLL は新しい値で上書き） */
  setGrad(g: Grad, old?: Grad) {
    this.mutate(() => {
      const c = this.course;
      const list = (c.grads ?? []).filter((x) => x !== old && (x.end <= g.start || x.start >= g.end));
      // 前のグラデの #SCROLL を消す（始点・終点に重ねて置いたものは残す）
      if (old) c.events = c.events.filter((e) => !(e.kind === 'scroll' && e.tick >= old.start && e.tick <= old.end && !e.pin));
      list.push(g);
      list.sort((a, b) => a.start - b.start);
      c.grads = list;
    });
  }

  /** グラデを消す（置いていた #SCROLL も消す。始点・終点に重ねて置いたものは残す） */
  removeGrad(g: Grad) {
    this.mutate(() => {
      const c = this.course;
      c.grads = (c.grads ?? []).filter((x) => x !== g);
      c.events = c.events.filter((e) => !(e.kind === 'scroll' && e.tick >= g.start && e.tick <= g.end && !e.pin));
    });
  }

  /** 自動で測った BPM・OFFSET を入れる（全部の難易度の #BPMCHANGE を置き換える。音符の拍の位置はそのまま） */
  applyTempo(plan: { bpm: number; offset: number; changes: { tick: number; bpm: number }[]; measures?: { tick: number; num: number; den: number }[] }) {
    this.mutate(() => {
      this.chart.bpm = plan.bpm;
      this.chart.offset = plan.offset;
      for (const c of this.chart.courses) {
        c.events = c.events.filter((e) => e.kind !== 'bpm' && (!plan.measures || e.kind !== 'measure'));
        for (const ch of plan.changes) c.events.push({ tick: ch.tick, kind: 'bpm', value: ch.bpm });
        for (const m of plan.measures ?? []) c.events.push({ tick: m.tick, kind: 'measure', num: m.num, den: m.den });
      }
    });
  }

  /** 風船の打数の目安: 1 秒に 15 打（切り上げ） */
  balloonHits(start: number, end: number) {
    const sec = this.timing.tickToTime(end) - this.timing.tickToTime(start);
    return Math.max(1, Math.ceil(sec * 15 - 1e-9));
  }

  /** その位置の風船（始点の近く、または連打の範囲の中） */
  balloonAt(rawTick: number, tol = 0): ENote | undefined {
    const tick = this.snap(rawTick);
    const n = this.offGridNear(rawTick, tol) ?? this.noteAt(tick) ?? this.longCovering(tick);
    return n?.type === 'balloon' ? n : undefined;
  }

  setBalloonHits(n: ENote, hits: number) {
    if (!(hits > 0)) return;
    this.mutate(() => { n.hits = Math.round(hits); });
  }

  /**
   * #MEASURE の道具でタップした位置。近く（tol の中）に #MEASURE か小節線があれば、その小節の頭（そこの #MEASURE を変える）。
   * 短い小節では、グリッドにそろえた位置が小節の頭から外れやすく、変えるつもりが小節の途中に置いてしまうため
   */
  private measureTapTick(rawTick: number, tick: number, tol: number): number {
    const ms = measures(this.course, rawTick + tol + 1);
    let best = tick;
    let bd = Infinity;
    const cand = [...ms.map((m) => m.start), ...this.course.events.filter((e) => e.kind === 'measure').map((e) => e.tick)];
    for (const t of cand) {
      const d = Math.abs(t - rawTick);
      if (d <= tol && d < bd) { bd = d; best = t; }
    }
    return best;
  }

  // ---------- イベント ----------

  addEvent(ev: EEvent) {
    // #MEASURE: 本当の長さ（拍）で置き直す（retimeMeasure）。小節の途中なら、そこから新しい小節が始まる
    if (ev.kind === 'measure') {
      let m = this.measureOf(ev.tick);
      // 小節の長さは TINY_TICKS より短くできないので、頭・終わりの近くなら頭・終わりに置く
      const end = m.start + m.length;
      if (ev.tick > m.start && (ev.tick - m.start < TINY_TICKS || end - ev.tick < TINY_TICKS)) {
        ev = { ...ev, tick: ev.tick - m.start < end - ev.tick ? m.start : end };
        m = this.measureOf(ev.tick);
      }
      const em = { ...ev, tick: Math.max(ev.tick, m.start) };
      this.mutate(() => {
        // 玄人・達人を開いていても、#MEASURE はどの分岐も同じなので、難易度の譜面そのものを変える
        this.path = null;
        retimeMeasure(this.mainCourse, em);
      });
      return;
    }
    // グラデの範囲（始点・終点を含む）に置く #SCROLL は、その位置のグラデの値の代わりにする（グラデを置き直しても消さない）
    if (ev.kind === 'scroll') {
      const t = ev.tick;
      ev = { tick: t, kind: 'scroll', value: ev.value, ...(ev.im ? { im: ev.im } : {}) };
      if (this.course.grads?.some((g) => t >= g.start && t <= g.end)) ev.pin = true;
    }
    this.mutate(() => {
      const ev2 = ev;
      this.course.events = this.course.events.filter((e) => !(e.tick === ev2.tick && e.kind === ev2.kind));
      this.course.events.push(ev2);
    });
  }

  /**
   * 選んでいる範囲の音符すべての位置に小節線が来るように #MEASURE を置く。
   * 最初の音符の前の小節はそこまでの長さにし、最後の音符の小節は元の次の小節線までにする（その先の小節線は動かさない）。
   * 音符の位置（時刻）は変わらない。置いた数を返す
   */
  barlinesAtNotes(): number {
    const ticks = [...new Set(this.selectedNotes().map((n) => n.tick))].sort((a, b) => a - b);
    if (!ticks.length) return 0;
    const first = this.measureOf(ticks[0]);
    const lastM = this.measureOf(ticks[ticks.length - 1]);
    const endTick = lastM.start + lastM.length;
    const after = this.measureOf(endTick);
    const add: EEvent[] = [];
    if (ticks[0] > first.start) add.push({ tick: first.start, kind: 'measure', ...measureFrac(ticks[0] - first.start, first.den) });
    ticks.forEach((t, i) => {
      const next = i + 1 < ticks.length ? ticks[i + 1] : endTick;
      if (next > t) add.push({ tick: t, kind: 'measure', ...measureFrac(next - t, (i + 1 < ticks.length ? first : lastM).den) });
    });
    // その先の小節は元の拍子のまま
    add.push({ tick: endTick, kind: 'measure', num: after.num, den: after.den });
    this.mutate(() => {
      this.course.events = this.course.events.filter((e) => !(e.kind === 'measure' && e.tick >= first.start && e.tick <= endTick));
      this.course.events.push(...add);
    });
    return ticks.length;
  }

  removeEvent(ev: EEvent) {
    this.mutate(() => {
      this.course.events = this.course.events.filter((e) => e !== ev);
    });
  }

  // ---------- 難易度 ----------

  selectCourse(i: number) {
    this.courseIndex = i;
    this.path = null;
    this.pendingLong = null;
    this.sel = null;
    this.emit(true);
  }

  addCourse(name: string, level: number, copyFrom?: ECourse) {
    this.mutate(() => {
      const src = copyFrom === this.path?.c ? this.mainCourse : copyFrom;
      const c = src
        ? { ...(JSON.parse(JSON.stringify(src)) as ECourse), name, level }
        : newCourse(name, level);
      this.chart.courses.push(c);
      this.courseIndex = this.chart.courses.length - 1;
    });
  }

  removeCourse(i: number) {
    if (this.chart.courses.length <= 1) return;
    this.mutate(() => {
      this.chart.courses.splice(i, 1);
      this.courseIndex = Math.min(this.courseIndex, this.chart.courses.length - 1);
    });
  }
}

/**
 * 長さ len（tick）の小節を表す #MEASURE の分数（分子・分母は整数）。
 * 分母はなるべく元の小節の分母（den）やその倍にする（4/4 の途中なら 2/4・3/8 など）
 */
export function measureFrac(len: number, den: number): { num: number; den: number } {
  const whole = TPB * 4;
  const tries = [den, den * 2, den * 4, den * 8, den * 16, 4, 8, 16, 32, 64, 12, 24, 48, 96, 192];
  for (const d of tries) {
    const n = (len * d) / whole;
    if (d > 0 && Math.abs(n - Math.round(n)) < 1e-9 && Math.round(n) > 0) return { num: Math.round(n), den: d };
  }
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(Math.round(len), whole);
  return { num: Math.round(len) / g, den: whole / g };
}

/** 全音符に対する長さ x（例 0.125）を、num/den にする（den はなるべく pref の倍数・2 の累乗） */
function fracOfWhole(x: number, pref: number): { num: number; den: number } {
  const tries = [pref, pref * 2, pref * 4, pref * 8, pref * 16];
  for (let d = 1; d <= 1 << 20; d *= 2) tries.push(d, d * 3);
  for (const d of tries) {
    const n = x * d;
    if (d > 0 && Math.abs(n - Math.round(n)) < 1e-9 && Math.round(n) > 0) return { num: Math.round(n), den: d };
  }
  // 割り切れない長さ（連分数でいちばん近い分数）
  let [h0, h1, k0, k1, v] = [0, 1, 1, 0, x];
  for (let i = 0; i < 40; i++) {
    const a = Math.floor(v);
    [h0, h1] = [h1, a * h1 + h0];
    [k0, k1] = [k1, a * k1 + k0];
    if (Math.abs(h1 / k1 - x) < 1e-12 || k1 > 1e7) break;
    v = 1 / (v - a);
  }
  return { num: Math.max(1, h1), den: Math.max(1, k1) };
}

/**
 * tick の位置に #MEASURE num/den を置く・変える。音符・命令の時刻は変えない（本当の長さ＝拍で数える）。
 * - 小節の途中なら、その小節の頭からそこまでを 1 つの小節にし、そこから新しい拍子の小節を始める
 * - 次の #MEASURE（無ければ譜面の終わりまで）までを新しい拍子の小節で埋め、割り切れない余りは短い小節にする。
 *   次の #MEASURE から先は同じ時刻のまま
 * - 小節の頭で変えて、新しい拍子の 1 小節が次の #MEASURE までより長ければ、その 1 小節にして、その先は後ろへ下がる
 *   （.tja の行を書き換えたときと同じ）
 * とても短い小節（1/1024 など）は、本当の長さより長い tick（TINY_TICKS）で持つので、tick の幅は本当の長さに比例しない。
 * そのため、tick ではなく拍で置き直し、その先の音符・命令の tick をずらす
 */
function retimeMeasure(c: ECourse, ev: { tick: number; num: number; den: number }) {
  c.events.sort((a, b) => a.tick - b.tick);
  const isM = (e: EEvent) => e.kind === 'measure';
  const nextEv = c.events.filter((e) => isM(e) && e.tick > ev.tick)[0];
  const N = nextEv ? nextEv.tick : Infinity;
  // 今の小節の並びと、各小節の頭の拍
  let maxTick = Math.max(ev.tick, contentEnd(c), c.endTick ?? 0, ...(c.grads ?? []).map((g) => g.end));
  for (const b of c.branches ?? []) for (const part of [b.e, b.m]) for (const n of part.notes) maxTick = Math.max(maxTick, n.endTick ?? n.tick);
  const old = measures(c, Number.isFinite(N) ? Math.max(N, maxTick) : maxTick);
  const beat0: number[] = [];
  let acc = 0;
  for (const m of old) { beat0.push(acc); acc += (4 * m.num) / m.den; }
  const beatOf = (t: number) => {
    let lo = 0;
    let hi = old.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (old[mid].start <= t) lo = mid;
      else hi = mid - 1;
    }
    const i = lo;
    const m = old[i];
    return beat0[i] + ((t - m.start) * ((4 * m.num) / m.den)) / m.length;
  };
  const m = measureAt(old, ev.tick);
  const R0 = m.start;
  const bR0 = beatOf(R0);
  // 新しい並び: [頭（小節の途中に置いたとき）] + 新しい拍子 × k + [余り]
  const segs: { beats: number; num: number; den: number; ticks: number }[] = [];
  if (ev.tick > R0) {
    const f = fracOfWhole((beatOf(ev.tick) - bR0) / 4, m.den);
    segs.push({ beats: (4 * f.num) / f.den, ...f, ticks: measureTicks(f.num, f.den) });
  }
  const b = (4 * ev.num) / ev.den;
  const L = measureTicks(ev.num, ev.den);
  const hb = segs.length ? segs[0].beats : 0;
  const total = Number.isFinite(N) ? beatOf(N) - bR0 - hb : Infinity;
  let k = Number.isFinite(total) ? Math.floor(total / b + 1e-9) : Infinity;
  let rem = Number.isFinite(total) ? total - k * b : 0;
  // 小節の頭で変えて、新しい拍子の 1 小節のほうが長いときだけ、その 1 小節にして後ろへ下げる（途中に置いたときは余りの小節にする）
  if (Number.isFinite(total) && k === 0 && !segs.length) { k = 1; rem = 0; }
  if (rem < 1e-9) rem = 0;
  const remF = rem > 0 ? fracOfWhole(rem / 4, ev.den) : null;
  const remTicks = remF ? measureTicks(remF.num, remF.den) : 0;
  const headTicks = segs.length ? segs[0].ticks : 0;
  const newEnd = Number.isFinite(N) ? R0 + headTicks + k * L + remTicks : Infinity;
  const shift = Number.isFinite(N) ? newEnd - N : 0;
  const fullBeats = Number.isFinite(k) ? k * b : Infinity;
  const mv = (t: number) => {
    if (t < R0) return t;
    if (t >= N) return t + shift;
    const u = beatOf(t) - bR0;
    if (u < hb) return Math.round(R0 + (u / hb) * headTicks);
    const v = u - hb;
    if (v < fullBeats - 1e-12) {
      const i = Math.floor(v / b + 1e-9);
      return Math.round(R0 + headTicks + i * L + ((v - i * b) / b) * L);
    }
    // 余りの小節（新しい拍子が長いときは、その 1 小節の中）
    const w = v - fullBeats;
    return remF ? Math.round(R0 + headTicks + k * L + (w / rem) * remTicks) : Math.round(R0 + headTicks + (v / b) * L);
  };
  remapCourse(c, mv);
  // #MEASURE を置き直す（頭・新しい拍子・余り。次の #MEASURE は mv で同じ時刻の所へ動いている）
  const at = R0 + headTicks;
  const drop = new Set([R0, at]);
  c.events = c.events.filter((e) => !(isM(e) && drop.has(e.tick)));
  if (segs.length) c.events.push({ tick: R0, kind: 'measure', num: segs[0].num, den: segs[0].den });
  // 頭と同じ長さの拍子なら、続けて書かない
  if (!segs.length || segs[0].ticks !== L || Math.abs(segs[0].beats - b) > 1e-9) c.events.push({ tick: at, kind: 'measure', num: ev.num, den: ev.den });
  if (remF) {
    const t = at + k * L;
    c.events = c.events.filter((e) => !(isM(e) && e.tick === t));
    c.events.push({ tick: t, kind: 'measure', ...remF });
  }
  c.events.sort((a, b2) => a.tick - b2.tick);
}

/** グラデに、#DELAY で重なって別の段に出ている所（holes）を付けたもの */
function withHoles(g: Grad, lanes: DelayLanes): Grad {
  const h = lanes.holes(g.start, g.end);
  const out = { ...g };
  if (h.length) out.holes = h;
  else delete out.holes;
  return out;
}

/** 譜面 c のグラデに、今の段の並びでの holes を付け直す */
function setGradHoles(chart: EChart, c: ECourse) {
  const lanes = new DelayLanes(c, new Timing(chart, c));
  for (const g of c.grads ?? []) {
    const h = lanes.holes(g.start, g.end);
    if (h.length) g.holes = h;
    else delete g.holes;
  }
}
