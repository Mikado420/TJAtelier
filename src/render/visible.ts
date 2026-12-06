import { jposAt, type Course } from '../chart/types';

/** 流れるもの（音符・小節線）の、位置を決める値 */
export interface Mover {
  time: number;
  endTime?: number;
  bpm: number;
  scroll: number;
}

/**
 * ふつうの流れ方（x = jx + (t − now) × bpm × scroll ÷ 60 × 1 拍の px）だけの譜面か。
 * #HBSCROLL・#BMSCROLL、縦に流れる SCROLL、速さが 0 以下のものがあれば false（全部を見て描く）
 */
export function plainScroll(course: Pick<Course, 'notes' | 'bars' | 'scrollMode'>): boolean {
  if (course.scrollMode) return false;
  const ok = (m: Mover & { scrollY?: number }) =>
    !m.scrollY && m.bpm > 0 && m.scroll > 0 && Number.isFinite(m.bpm) && Number.isFinite(m.scroll) &&
    Number.isFinite(m.time) && (m.endTime === undefined || Number.isFinite(m.endTime));
  return course.notes.every(ok) && course.bars.every(ok);
}

/** 判定枠の位置のずれ（#JPOSSCROLL）の、譜面の中の最小・最大（jposAt の値） */
export function jposRange(moves: Course['jpos']): [number, number] {
  let lo = 0;
  let hi = 0;
  if (!moves) return [lo, hi];
  // 区分ごとに一次式なので、端（動き始め・動き終わり）だけ見ればよい
  for (const m of moves) {
    for (const t of [m.start, m.start + Math.max(0, m.time)]) {
      const v = jposAt(moves, t);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return [lo, hi];
}

/** 境目の計算の誤差の吸収（px）。候補を少し広めにとるだけなので、描くものは変わらない */
const MARGIN = 2;

/**
 * 画面に入るかもしれない音符（小節線）の目次。
 * x = jx + (t − now) × v（v = bpm × scroll ÷ 60 × pxPerBeat）なので、
 * 入る時刻 = t − (R − jx最小) ÷ v、出る時刻 = (endTime ?? t) + (jx最大 − L) ÷ v を前もって求めておき、
 * 毎フレームはその間にあるものだけを返す（本当に入っているかは、描く側で今までどおり確かめる）
 */
export class VisibleIndex {
  private readonly order: Int32Array;
  private readonly enter: Float64Array;
  private readonly exit: Float64Array;
  private ptr = 0;
  private last = NaN;
  /** 今の候補（index の小さい順） */
  private readonly active: number[] = [];

  /**
   * items: 流れるもの。pxPerBeat: 1 拍ぶんの px（速さの設定を掛けたもの）。
   * L・R: 画面の左右の境目（x がこの間に掛かるものを描く）。jx: 判定枠の x の最小・最大
   */
  constructor(items: readonly Mover[], pxPerBeat: number, L: number, R: number, jxMin: number, jxMax: number) {
    const n = items.length;
    this.enter = new Float64Array(n);
    this.exit = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const m = items[i];
      const v = ((m.bpm * m.scroll) / 60) * pxPerBeat;
      this.enter[i] = m.time - (R + MARGIN - jxMin) / v;
      this.exit[i] = (m.endTime ?? m.time) + (jxMax - (L - MARGIN)) / v;
    }
    const idx = Array.from({ length: n }, (_, i) => i);
    idx.sort((a, b) => this.enter[a] - this.enter[b] || a - b);
    this.order = Int32Array.from(idx);
  }

  /** 時刻 now に画面に入るかもしれないものの index（小さい順） */
  at(now: number): readonly number[] {
    const a = this.active;
    if (!(now >= this.last)) {
      // 初めて・時刻が戻った: 作り直す
      this.ptr = 0;
      a.length = 0;
    }
    this.last = now;
    let added = false;
    const order = this.order;
    while (this.ptr < order.length && this.enter[order[this.ptr]] <= now) {
      const i = order[this.ptr++];
      if (this.exit[i] >= now) { a.push(i); added = true; }
    }
    let w = 0;
    for (let r = 0; r < a.length; r++) if (this.exit[a[r]] >= now) a[w++] = a[r];
    a.length = w;
    if (added) a.sort((x, y) => x - y);
    return a;
  }
}
