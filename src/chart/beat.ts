import type { Course } from './types';

/**
 * 今の小節の拍子と、小節の中の位置（0〜1）。BPM が小節の途中で変わっても、拍の長さ（1 拍 = den 分音符）で数える。
 * 最初の小節より前は pos = -1。小節が無ければ null
 */
export function measureBeat(course: Pick<Course, 'measures' | 'params'>, now: number): { num: number; den: number; pos: number } | null {
  const ms = course.measures;
  if (!ms?.length) return null;
  let mi = -1;
  for (let i = 0; i < ms.length; i++) {
    if (ms[i].time > now + 1e-6) break;
    mi = i;
  }
  const m = ms[Math.max(0, mi)];
  if (mi < 0) return { num: m.num, den: m.den, pos: -1 };
  const end = mi + 1 < ms.length ? ms[mi + 1].time : Infinity;
  const ps = course.params ?? [];
  // a から b までの拍の数
  const beats = (a: number, b: number) => {
    let bpm = ps[0]?.bpm ?? 120;
    for (const p of ps) {
      if (p.time > a + 1e-9) break;
      bpm = p.bpm;
    }
    let t = a;
    let sum = 0;
    for (const p of ps) {
      if (p.time <= a + 1e-9) continue;
      if (p.time >= b) break;
      sum += ((p.time - t) * bpm) / 60;
      t = p.time;
      bpm = p.bpm;
    }
    sum += ((b - t) * bpm) / 60;
    return (sum * m.den) / 4;
  };
  const total = Number.isFinite(end) ? beats(m.time, end) : m.num;
  const pos = Math.max(0, Math.min(0.9999, beats(m.time, now) / Math.max(1e-6, total)));
  return { num: m.num, den: m.den, pos };
}
