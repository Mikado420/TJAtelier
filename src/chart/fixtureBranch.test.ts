import { describe, expect, it } from 'vitest';
import { Game } from '../engine/game';
import { parseTJA } from './tja';
import { toPlayable, TPB } from './model';
// 分岐の確認用の譜面（普通 → 玄人 → 達人 → 普通）
import TJA from './fixtures/branch.tja?raw';

const BAR = TPB * 4;

describe('分岐の確認用の譜面', () => {
  it('4 つの区間を読む', () => {
    const c = parseTJA(TJA).courses[0];
    const bs = c.branches!;
    expect(bs).toHaveLength(4);
    expect(bs.map((b) => [b.type, b.x, b.y])).toEqual([['p', 101, 101], ['p', 0, 101], ['p', 0, 0], ['p', 101, 101]]);
    // 共通 2 小節のあと、2 小節ずつ並ぶ
    expect(bs.map((b) => [b.start / BAR, b.end / BAR])).toEqual([[2, 4], [4, 6], [6, 8], [8, 10]]);
    for (const b of bs) {
      expect(b.e.notes).toHaveLength(16);
      expect(b.m.notes).toHaveLength(25);
    }
  });

  it('全部「良」で叩くと 普通 → 玄人 → 達人 → 普通 と切り替わる', () => {
    const chart = parseTJA(TJA);
    const p = toPlayable(chart, chart.courses[0]);
    const g = new Game(p.notes, p);
    const path: [number, number][] = [];
    g.onBranch = (_i, from, to) => path.push([from, to]);
    for (const n of [...p.notes].sort((a, b) => a.time - b.time)) {
      if (n.type !== 'don' && n.type !== 'ka') continue;
      g.update(n.time);
      if (g.active(n)) g.hit(n.type, n.time);
    }
    g.update(60);
    expect(path).toEqual([[0, 0], [0, 1], [1, 2], [2, 0]]);
    expect(g.stats.bad).toBe(0);
  });

  it('叩かなくても条件の通りに切り替わる', () => {
    const chart = parseTJA(TJA);
    const p = toPlayable(chart, chart.courses[0]);
    const g = new Game(p.notes, p);
    const to: number[] = [];
    g.onBranch = (_i, _from, t) => to.push(t);
    g.update(60);
    expect(to).toEqual([0, 1, 2, 0]);
  });
});
