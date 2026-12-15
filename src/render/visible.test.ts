import { describe, expect, it } from 'vitest';
import { parseTJA } from '../chart/tja';
import { toPlayable } from '../chart/model';
import { jposAt, scrollAheadV, type Course } from '../chart/types';
import { Game } from '../engine/game';
import { jposRange, plainScroll, VisibleIndex } from './visible';

/** 再現できる乱数 */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** SCROLL・BPM・JPOS・連打・風船・分岐の入ったランダムな譜面 */
function randomCourse(seed: number): Course {
  const r = rng(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const measure = () => {
    const len = pick([4, 8, 12, 16, 24]);
    let s = '';
    for (let i = 0; i < len; i++) s += pick(['0', '0', '1', '2', '3', '4', '1', '2']);
    return s;
  };
  const body: string[] = [];
  for (let m = 0; m < 40; m++) {
    if (r() < 0.25) body.push(`#SCROLL ${(0.1 + r() * 4).toFixed(2)}`);
    if (r() < 0.2) body.push(`#BPMCHANGE ${(40 + r() * 300).toFixed(1)}`);
    if (r() < 0.15) body.push(`#JPOSSCROLL ${(r() * 2).toFixed(2)} ${Math.round(r() * 800 - 400)} ${pick([0, 1])}`);
    if (r() < 0.1) {
      body.push('#BRANCHSTART p,30,70', '#N', measure() + ',', '#E', measure() + ',', '#M', measure() + ',', '#BRANCHEND');
      continue;
    }
    const k = r();
    if (k < 0.1) body.push(`${pick(['5', '6'])}000000${pick(['0', '8'])}${pick(['0', '1'])}00000${pick(['', '0'])}8,`);
    else if (k < 0.18) body.push('7000000008,');
    else body.push(measure() + ',');
  }
  const tja = `TITLE:R\nBPM:${(60 + r() * 200).toFixed(1)}\nOFFSET:-${(r() * 2).toFixed(2)}\nCOURSE:Oni\nLEVEL:9\nBALLOON:${Array(40).fill(5).join(',')}\n#START\n${body.join('\n')}\n#END\n`;
  return ((c) => toPlayable(c, c.courses[0]))(parseTJA(tja));
}

/** 全部を見たときに境目の内側に入るもの（描く側と同じ式） */
function scanAll(items: { time: number; endTime?: number; bpm: number; scroll: number }[], ppb: number, L: number, R: number, jx: number, now: number) {
  const out: number[] = [];
  items.forEach((m, i) => {
    if (inside(m, ppb, L, R, jx, now)) out.push(i);
  });
  return out;
}
function inside(m: { time: number; endTime?: number; bpm: number; scroll: number }, ppb: number, L: number, R: number, jx: number, now: number) {
  const x = jx + scrollAheadV(undefined, m.time, m.bpm, m.scroll, undefined, now, null) * ppb;
  const endX = m.endTime !== undefined ? jx + scrollAheadV(undefined, m.endTime, m.bpm, m.scroll, undefined, now, null) * ppb : x;
  return !(Math.max(x, endX) < L || Math.min(x, endX) > R);
}

describe('画面に入る音符の目次（VisibleIndex）', () => {
  // [1 拍の px（速さ 1）、左、右、判定枠の x、JPOS の倍率]（renderer の音符・小節線、アトリエ スキンの音符・小節線）
  const geoms: [number, number, number, number, number][] = [
    [1470 / 4, 515 - 120, 1700 + 120, 634, 1700 / 1280],
    [1470 / 4, 515, 1700, 634, 1700 / 1280],
    [1424 / 4, 498 - 300, 1920 + 200, 619, 1.5],
    [1424 / 4, 498, 1920, 619, 1.5],
  ];
  for (let seed = 1; seed <= 12; seed++) {
    it(`ランダムな譜面 ${seed}: 全部を見たときと、選ばれる音符・小節線が同じ`, () => {
      const course = randomCourse(seed);
      expect(plainScroll(course)).toBe(true);
      const game = new Game(course.notes, { ...course });
      const notes = game.states.map((s) => s.note);
      expect(notes.some((n) => n.type === 'roll' || n.type === 'balloon' || n.type === 'bigRoll')).toBe(true);
      // 分岐・JPOS が入っていること
      if (seed <= 3) expect(!!course.branches?.length || !!course.jpos?.length).toBe(true);
      const r = rng(seed * 7919);
      let fewer = 0;
      const [lo, hi] = jposRange(course.jpos);
      const end = (notes.at(-1)?.endTime ?? notes.at(-1)?.time ?? 10) + 3;
      for (const [base, L, R, JX, js] of geoms) {
        for (const speed of [0.5, 1, 3.7]) {
          const ppb = base * speed;
          for (const items of [notes, course.bars]) {
            const vi = new VisibleIndex(items, ppb, L, R, JX + lo * js, JX + hi * js);
            let now = -3;
            for (let step = 0; step < 400; step++) {
              // ほとんどは進め、ときどき戻す・飛ばす
              const k = r();
              now += k < 0.08 ? -r() * 5 : k < 0.12 ? r() * 8 : r() * 0.12;
              if (now > end) now = -3 + r() * 3;
              const jx = JX + jposAt(course.jpos, now) * js;
              const want = scanAll(items, ppb, L, R, jx, now);
              const got = vi.at(now).filter((i) => inside(items[i], ppb, L, R, jx, now));
              expect(got).toEqual(want);
              if (vi.at(now).length * 2 < items.length) fewer++;
            }
          }
        }
      }
      // 候補は全体よりずっと少ない
      expect(fewer).toBeGreaterThan(1000);
    });
  }

  it('全部を見て描く譜面', () => {
    const tja = (head: string, body: string) =>
      ((c) => toPlayable(c, c.courses[0]))(parseTJA(`BPM:120\nCOURSE:Oni\nLEVEL:5\n${head}\n#START\n${body}\n#END\n`));
    expect(plainScroll(tja('', '1111,'))).toBe(true);
    expect(plainScroll(tja('#HBSCROLL', '1111,'))).toBe(false);
    expect(plainScroll(tja('#BMSCROLL', '1111,'))).toBe(false);
    expect(plainScroll(tja('', '#SCROLL -1\n1111,'))).toBe(false);
    expect(plainScroll(tja('', '#SCROLL 0\n1111,'))).toBe(false);
    expect(plainScroll(tja('', '#SCROLL 1+1i\n1111,'))).toBe(false);
  });
});
