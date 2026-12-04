import { branchPath, measureAt, measures, measureTicks, remapCourse, shiftCourse, sortCourse, TPB, type ECourse, type EEvent, type ENote } from '../chart/model';
import { measureFrac } from './editor';
import { bpmFn, timeFn } from './grad';

/**
 * ストロボ（選んだ範囲 [start, end) に使う）
 *
 * 1 コマ（1 ÷ fps 秒）に 1 本ずつ小節線（か連打）が流れてくるようにして、止まって見せる。
 *   N = round(240 ÷ BPM × fps) とし、#MEASURE 1/N の小節を並べる（BPM が変わる所で N を決め直す）。
 *   小節線どうしの間隔は MEASURE_PX × #SCROLL ÷ N なので、#SCROLL = N ÷ k でおよそ k 本見える。
 *   コマで割り切れない残りの秒数は、プラスの #DELAY で埋める。
 *
 * 範囲の中（両端より内側）に音符があるとき:
 *   範囲の終わりがある小節の後ろに、#DELAY -(小節の終わり − 範囲の始まり の秒数) を置いて、そこにストロボの区間を置く。
 *   元の音符・#SCROLL・#MEASURE はそのまま。区間の後ろでプラスの #DELAY を置いて、次の小節の時刻に戻す。
 * 音符が両端にだけある・無いとき:
 *   範囲そのものをストロボの小節に置き換える（小節の途中から始まる・終わるときは、その小節を切る）。
 *   左の端の音符の所だけ、#SCROLL を元の値にする（右の端は、範囲の後ろで元に戻すのでそのまま）。
 * 範囲の後ろでは、#MEASURE・#SCROLL・#BPMCHANGE・小節線を元の状態に戻す。
 */

export type StrobeKind = 'bar' | 'roll' | 'bigRoll';
export type StrobeMode = 'linear' | 'geometric' | 'count';

export interface StrobeOpts {
  kind: StrobeKind;
  fps: number;
  /** 開始値・終了値（等差・等比は #SCROLL の値。本数は見える本数で、#SCROLL = N ÷ 本数） */
  from: number;
  to: number;
  mode: StrobeMode;
  /** 小数の桁数 */
  digits: number;
}

/** ハイスピード 1.0 で 1 小節が流れる距離（プレイ画面の基準 2000 幅） */
const MEASURE_PX = 1470;
/** 小節線が見える幅（判定枠の中心から左 119・右 1366） */
const VISIBLE_PX = 119 + 1366;

/** その BPM・fps での 1 コマの小節（1/N の N） */
export const strobeN = (bpm: number, fps: number) => Math.max(1, Math.round((240 / bpm) * fps));

export function strobeValid(o: StrobeOpts): boolean {
  if (!(o.fps > 0) || !Number.isFinite(o.from) || !Number.isFinite(o.to) || !o.from || !o.to) return false;
  if (o.mode === 'geometric' && !(o.from * o.to > 0)) return false;
  if (o.mode === 'count' && !(o.from > 0 && o.to > 0)) return false;
  return true;
}

/** 進み具合 t（0〜1）の #SCROLL（n: その所の N。本数のときだけ使う） */
export function strobeScroll(o: Pick<StrobeOpts, 'from' | 'to' | 'mode'>, t: number, n: number): number {
  const { from: a, to: b } = o;
  if (o.mode === 'count') return n / (a + (b - a) * t);
  if (a === b) return a;
  if (o.mode === 'geometric') return a * Math.pow(b / a, t);
  return a + (b - a) * t;
}

/** #SCROLL s のとき、見える小節線のおよその本数 */
export const strobeCount = (n: number, s: number) => (VISIBLE_PX / MEASURE_PX) * (n / Math.abs(s));

/** 1 コマで止まった線が流れて見える量（px。N を丸めた分） */
export function strobeDrift(bpm: number, fps: number, s: number): number {
  const n = strobeN(bpm, fps);
  const exact = (240 / bpm) * fps;
  return Math.abs(((MEASURE_PX * s) / n) * (n / exact - 1));
}

const round = (v: number, digits: number) => {
  const r = Number(v.toFixed(Math.max(0, Math.min(6, Math.round(digits)))));
  return Object.is(r, -0) ? 0 : r;
};

/** 範囲の中（両端より内側）に音符があるか（分岐のどの譜面でも。連打は範囲にかかっていれば中） */
export function strobeNeedsDelay(c: ECourse, start: number, end: number): boolean {
  const inner = (n: ENote) => (n.tick > start && n.tick < end) || (n.endTick !== undefined && n.tick < end && n.endTick > start);
  if (c.notes.some(inner)) return true;
  return (c.branches ?? []).some((b) => [b.e, b.m].some((p) => p.notes.some(inner)));
}

/** その tick の時刻（同じ tick の命令（#DELAY など）より前） */
function timeBefore(c: ECourse, baseBpm: number, tick: number): number {
  return timeFn({ ...c, events: c.events.filter((e) => e.tick !== tick) }, baseBpm)(tick);
}

/** 頭から見て、tick より前（tick ちょうどは入れない）で最後のその種類の命令 */
function lastBefore<K extends EEvent['kind']>(c: ECourse, kind: K, tick: number): Extract<EEvent, { kind: K }> | undefined {
  let best: EEvent | undefined;
  for (const e of c.events) if (e.kind === kind && e.tick < tick && (!best || e.tick >= best.tick)) best = e;
  return best as Extract<EEvent, { kind: K }> | undefined;
}

interface Seg { bpm: number; n: number; frames: number; rest: number }

/** 範囲を BPM の変わり目で分けた区間（コマの数と、コマで割り切れない残りの秒数） */
function segments(c: ECourse, start: number, end: number, baseBpm: number, fps: number): Seg[] {
  const bpmAt = bpmFn(c, baseBpm);
  const time = timeFn(c, baseBpm);
  const cuts = [start, ...c.events.filter((e) => e.kind === 'bpm' && e.tick > start && e.tick < end).map((e) => e.tick), end];
  const ticks = [...new Set(cuts)].sort((a, b) => a - b);
  const out: Seg[] = [];
  for (let i = 0; i + 1 < ticks.length; i++) {
    const a = ticks[i];
    const b = ticks[i + 1];
    const bpm = bpmAt(a);
    const n = strobeN(bpm, fps);
    const dur = Math.max(0, (i + 2 === ticks.length ? timeBefore(c, baseBpm, b) : time(b)) - time(a));
    const frame = 240 / bpm / n;
    const frames = Math.floor(dur / frame + 1e-9);
    out.push({ bpm, n, frames, rest: dur - frames * frame });
  }
  return out;
}

export interface StrobeInfo {
  /** 区間ごとの N */
  ns: number[];
  /** #DELAY を使うか */
  delay: boolean;
  /** コマの数 */
  frames: number;
  /** 見える本数（始め・終わり） */
  count: [number, number];
  /** #SCROLL（始め・終わり） */
  scroll: [number, number];
  /** 1 コマのずれ（px。始め・終わり） */
  drift: [number, number];
}

export function strobeInfo(c: ECourse, start: number, end: number, baseBpm: number, o: StrobeOpts): StrobeInfo | null {
  if (!(end > start) || !(o.fps > 0)) return null;
  const segs = segments(c, start, end, baseBpm, o.fps);
  if (!segs.length) return null;
  const s0 = segs[0];
  const s1 = segs[segs.length - 1];
  const v0 = strobeScroll(o, 0, s0.n);
  const v1 = strobeScroll(o, 1, s1.n);
  return {
    ns: [...new Set(segs.map((s) => s.n))],
    delay: strobeNeedsDelay(c, start, end),
    frames: segs.reduce((k, s) => k + s.frames, 0),
    count: [strobeCount(s0.n, v0), strobeCount(s1.n, v1)],
    scroll: [v0, v1],
    drift: [strobeDrift(s0.bpm, o.fps, v0), strobeDrift(s1.bpm, o.fps, v1)],
  };
}

/** 置き場所: 分岐の区間の中なら、普通・玄人・達人の 3 つ（玄人・達人は区間の音符・命令） */
function places(c: ECourse, tick: number): { notes: ENote[]; events: EEvent[]; k: 0 | 1 | 2 }[] {
  const b = (c.branches ?? []).find((x) => tick >= x.start && tick < x.end);
  const out: { notes: ENote[]; events: EEvent[]; k: 0 | 1 | 2 }[] = [{ notes: c.notes, events: c.events, k: 0 }];
  if (b) out.push({ notes: b.e.notes, events: b.e.events, k: 1 }, { notes: b.m.notes, events: b.m.events, k: 2 });
  return out;
}

/**
 * ストロボを置く。置けたら #DELAY を使ったかとコマの数を返す（範囲が 1 コマより短いなどで置けなければ null）
 */
export function applyStrobe(c: ECourse, start: number, end: number, baseBpm: number, o: StrobeOpts): { delay: boolean; frames: number } | null {
  if (!(end > start) || !strobeValid(o)) return null;
  sortCourse(c);
  const segs = segments(c, start, end, baseBpm, o.fps);
  const total = segs.reduce((k, s) => k + s.frames, 0);
  if (!total) return null;
  const delay = strobeNeedsDelay(c, start, end);
  const ms = measures(c, end + TPB * 16);
  const mStart = measureAt(ms, start);
  const mEndOf = measureAt(ms, end);
  // 範囲の終わり以上で、いちばん前の小節の頭
  const me = mEndOf.start === end ? end : mEndOf.start + mEndOf.length;
  const mAtMe = measureAt(ms, me);
  const time = timeFn(c, baseBpm);
  const ts = time(start);
  const te = timeBefore(c, baseBpm, me);
  const tEnd = timeBefore(c, baseBpm, end);
  // 元に戻す値（分岐の譜面ごと）
  const scrollBack = (tick: number, upto: boolean) => ([0, 1, 2] as const).map((k) => {
    const p = branchPath(c, k);
    let v = 1;
    let at = -Infinity;
    for (const e of p.events) if (e.kind === 'scroll' && (upto ? e.tick <= tick : e.tick < tick) && e.tick >= at) { v = e.value; at = e.tick; }
    const has = p.events.some((e) => e.kind === 'scroll' && e.tick === tick);
    return { v, has };
  });
  const bpmBack = lastBefore(c, 'bpm', delay ? me : end)?.value ?? baseBpm;
  const barBack = lastBefore(c, 'barline', me)?.on ?? true;
  /** ストロボの頭の手前の小節線の状態 */
  let bar = delay ? barBack : (lastBefore(c, 'barline', start)?.on ?? true);
  const hasAt = (kind: EEvent['kind'], tick: number) => c.events.some((e) => e.kind === kind && e.tick === tick);
  const edgeStart = !delay && [0, 1, 2].some((k) => branchPath(c, k as 0 | 1 | 2).notes.some((n) => n.tick === start));
  const startScroll = scrollBack(start, true);
  const endScroll = delay ? scrollBack(me, false) : scrollBack(end, false);
  const keepMeMeasure = hasAt('measure', me);
  const keepMeBar = hasAt('barline', me);
  const keepBpm = hasAt('bpm', delay ? me : end);

  // ストロボの区間の小節の tick の長さ
  const blockLen = segs.reduce((k, s) => k + s.frames * measureTicks(1, s.n), 0);

  // 置き場所を空ける
  let s0: number; // 区間の頭
  let after: number; // 区間の後ろ（次に続く所）
  let next = 0; // 元の次の小節の頭（範囲の後ろに小節の残りがあれば、その後ろ）
  let restOff = false; // 範囲の後ろの、小節の残りの頭に線を出さない
  const newEv: EEvent[] = [];
  const setBar = (tick: number, on: boolean) => { if (on !== bar) { newEv.push({ tick, kind: 'barline', on }); bar = on; } };
  /** 左の端の音符の所の #SCROLL（元の値。分岐の譜面ごとに違う） */
  let edgeAt: number | null = null;
  if (delay) {
    shiftCourse(c, me, blockLen);
    s0 = me;
    after = me + blockLen;
    next = after;
    newEv.push({ tick: s0, kind: 'delay', value: -(te - ts) });
    // グラデが区間をまたぐと、置き直したときにストロボの #SCROLL を消すので外す
    if (c.grads) c.grads = c.grads.filter((g) => !(g.start < s0 && g.end >= s0));
  } else {
    // 小節の途中から始まるなら、その小節を切る。範囲の後ろの、小節の残りも 1 つの小節にする
    const head = mStart.start;
    const f1 = start > head ? measureFrac(start - head, mStart.den) : null;
    const l1 = f1 ? measureTicks(f1.num, f1.den) : 0;
    const f2 = end < me ? measureFrac(me - end, mEndOf.den) : null;
    const l2 = f2 ? measureTicks(f2.num, f2.den) : 0;
    const a1 = head + l1; // 区間の頭
    const a2 = a1 + blockLen; // 範囲の後ろ（小節の残り）の頭
    const a3 = a2 + l2; // 元の次の小節の頭
    const mv = (t: number) => {
      if (t < head) return t;
      if (t < start) return head + ((t - head) * l1) / (start - head);
      if (t < end) return a1 + ((t - start) * blockLen) / (end - start);
      if (t < me) return a2 + ((t - end) * l2) / (me - end);
      return t + (a3 - me);
    };
    // 範囲の中の #MEASURE・#SCROLL・#BPMCHANGE・#DELAY・小節線は置き直す
    const drop = (e: EEvent) =>
      (e.kind === 'measure' && e.tick >= head && e.tick < me) ||
      (e.kind === 'scroll' && e.tick >= start && e.tick < end) ||
      ((e.kind === 'bpm' || e.kind === 'delay') && e.tick > start && e.tick < end) ||
      (e.kind === 'barline' && e.tick >= start && e.tick < me);
    c.events = c.events.filter((e) => !drop(e));
    for (const b of c.branches ?? []) for (const p of [b.e, b.m]) p.events = p.events.filter((e) => !drop(e));
    if (c.grads) c.grads = c.grads.filter((g) => g.end < start || g.start >= end);
    remapCourse(c, (t) => Math.round(mv(t)));
    if (f1) newEv.push({ tick: head, kind: 'measure', num: f1.num, den: f1.den });
    s0 = a1;
    after = a2;
    next = a3;
    if (f2) {
      newEv.push({ tick: a2, kind: 'measure', num: f2.num, den: f2.den });
      restOff = true;
    }
  }

  // ストロボの区間
  let tick = s0;
  let now = ts;
  let i = 0;
  let prevScroll: number | null = null;
  let curBpm = delay ? (lastBefore(c, 'bpm', s0)?.value ?? baseBpm) : segs[0].bpm;
  const rolls: { tick: number; len: number }[] = [];
  setBar(s0, o.kind === 'bar');
  let pend = 0; // まだ埋めていない秒数（コマで割り切れない残り）
  segs.forEach((s) => {
    if (!s.frames) { pend += s.rest; return; }
    if (pend > 1e-9) { newEv.push({ tick, kind: 'delay', value: pend }); now += pend; }
    pend = 0;
    if (s.bpm !== curBpm) { newEv.push({ tick, kind: 'bpm', value: s.bpm }); curBpm = s.bpm; }
    newEv.push({ tick, kind: 'measure', num: 1, den: s.n });
    const len = measureTicks(1, s.n);
    for (let f = 0; f < s.frames; f++, i++) {
      const at = tick + f * len;
      const keepOrig = !delay && i === 0 && edgeStart;
      if (!keepOrig) {
        const v = round(strobeScroll(o, total > 1 ? i / (total - 1) : 0, s.n), o.digits);
        if (v !== prevScroll) { newEv.push({ tick: at, kind: 'scroll', value: v }); prevScroll = v; }
      } else {
        edgeAt = at;
        prevScroll = null;
      }
      if (o.kind !== 'bar' && !keepOrig) rolls.push({ tick: at, len });
    }
    tick += s.frames * len;
    now += s.frames * (240 / s.bpm / s.n);
    // 割り切れない残り（次の区間の頭か、区間の後ろで埋める）
    pend += s.rest;
  });

  // 区間の後ろ: 時刻を合わせ、元の状態に戻す
  const gap = (delay ? te : tEnd) - now;
  if (gap > 1e-7) newEv.push({ tick: after, kind: 'delay', value: gap });
  if (!keepBpm && bpmBack !== curBpm) newEv.push({ tick: after, kind: 'bpm', value: bpmBack });
  if (!keepMeMeasure) newEv.push({ tick: next, kind: 'measure', num: mAtMe.num, den: mAtMe.den });
  if (restOff) setBar(after, false);
  if (!keepMeBar) setBar(next, barBack);

  // 命令を入れる（#SCROLL は分岐の区間なら 3 つの譜面に。ほかは共通）
  for (const e of newEv) {
    if (e.kind === 'scroll') for (const p of places(c, e.tick)) p.events.push({ ...e });
    else c.events.push(e);
  }
  if (edgeAt !== null) for (const p of places(c, edgeAt)) p.events.push({ tick: edgeAt, kind: 'scroll', value: startScroll[p.k].v });
  for (const p of places(c, after)) {
    const back = endScroll[p.k];
    if (!back.has) p.events.push({ tick: after, kind: 'scroll', value: back.v });
  }
  for (const r of rolls) {
    for (const p of places(c, r.tick)) p.notes.push({ tick: r.tick, type: o.kind === 'bigRoll' ? 'bigRoll' : 'roll', endTick: r.tick + Math.max(1, Math.floor(r.len / 2)) });
  }
  sortCourse(c);
  return { delay, frames: total };
}
