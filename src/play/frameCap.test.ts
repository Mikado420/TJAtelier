import { describe, expect, it } from 'vitest';
import { FrameCap } from './frameCap';

/** hz の画面で sec 秒まわし、描いた時刻（秒）を返す。音の時計は ±jit 秒ずつ揺れる */
function run(hz: number, sec: number, jit = 0) {
  const cap = new FrameCap();
  const out: number[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let k = 0; k < hz * sec; k++) {
    const wall = 1000 + (k * 1000) / hz;
    const now = 0.5 + (k / hz) + rnd() * jit;
    const t = cap.next(now, wall);
    if (t !== null) out.push(Math.round(t * 60));
  }
  return out;
}

const steps = (xs: number[]) => xs.slice(1).map((x, i) => x - xs[i]);

describe('フレームレート 60', () => {
  it('60Hz: 音の時計が揺れても、毎回 1 コマずつ進む', () => {
    const d = steps(run(60, 3, 0.004));
    expect(d.every((x) => x === 1)).toBe(true);
  });

  it('120Hz: 2 回に 1 回描き、1 コマずつ進む', () => {
    const xs = run(120, 3, 0.003);
    expect(xs.length).toBeGreaterThanOrEqual(179);
    expect(xs.length).toBeLessThanOrEqual(181);
    expect(steps(xs).every((x) => x === 1)).toBe(true);
  });

  it('144Hz: 1 秒に 60 コマ、1 コマずつ進む', () => {
    const xs = run(144, 3);
    expect(Math.abs(xs.length - 180)).toBeLessThanOrEqual(1);
    expect(steps(xs).every((x) => x === 1)).toBe(true);
  });

  it('曲の時刻が飛んだら、そこに合わせ直す', () => {
    const cap = new FrameCap();
    expect(cap.next(1, 0)).toBe(1);
    expect(cap.next(1 + 1 / 60, 1000 / 60)).toBeCloseTo(1 + 1 / 60, 9);
    expect(cap.next(5, (2 * 1000) / 60)).toBe(5);
  });
});
