import { describe, expect, it } from 'vitest';
import { keepWhileAway } from './net';

describe('keepWhileAway（切れているあいだの送りもの）', () => {
  it('続いた様子は 1 つにまとめ、判定は足し、叩いた入力は捨てる', () => {
    const list: Record<string, unknown>[] = [];
    for (let i = 0; i < 1000; i++) keepWhileAway(list, { t: 'st', s: i, c: i, g: 50, j: i % 5 ? [] : [[i, 1, i]], h: [[i, 0]] });
    keepWhileAway(list, { t: 'fin', r: { score: 999 } });
    expect(list.length).toBe(2);
    expect(list[0]).toMatchObject({ t: 'st', s: 999, c: 999, h: [] });
    expect((list[0].j as unknown[]).length).toBe(200);
    expect(list[1].t).toBe('fin');
  });
  it('判定が 300 件を超えたら次の様子に分ける', () => {
    const list: Record<string, unknown>[] = [];
    for (let i = 0; i < 700; i++) keepWhileAway(list, { t: 'st', s: i, c: 0, g: 0, j: [[i, 1]], h: [] });
    expect(list.map((m) => (m.j as unknown[]).length)).toEqual([300, 300, 100]);
  });
});
