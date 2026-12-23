import { describe, expect, it } from 'vitest';
import { measureBeat } from './beat';

describe('measureBeat（今の小節の中の位置）', () => {
  const p120 = [{ time: 0, bpm: 120, scroll: 1 }];
  it('4/4・BPM 120 なら 1 小節 2 秒を拍で数える', () => {
    const c = { measures: [{ time: 0, num: 4, den: 4 }, { time: 2, num: 4, den: 4 }], params: p120 };
    expect(measureBeat(c, 0.5)).toEqual({ num: 4, den: 4, pos: 0.25 });
    expect(measureBeat(c, 2.5)?.pos).toBeCloseTo(0.25);
  });
  it('最初の小節より前は -1、小節が無ければ null', () => {
    expect(measureBeat({ measures: [{ time: 1, num: 3, den: 4 }], params: p120 }, 0.5)).toEqual({ num: 3, den: 4, pos: -1 });
    expect(measureBeat({ measures: [], params: p120 }, 0)).toBeNull();
  });
  it('小節の途中で BPM が変わっても拍の長さで進む', () => {
    // 4/4。最初の 2 拍は BPM 120（1 秒）、残り 2 拍は BPM 60（2 秒）。小節は 3 秒
    const c = { measures: [{ time: 0, num: 4, den: 4 }, { time: 3, num: 4, den: 4 }], params: [{ time: 0, bpm: 120, scroll: 1 }, { time: 1, bpm: 60, scroll: 1 }] };
    expect(measureBeat(c, 1)?.pos).toBeCloseTo(0.5);
    expect(measureBeat(c, 2)?.pos).toBeCloseTo(0.75);
  });
  it('7/8 は 8 分音符を 1 拍として数える', () => {
    // BPM 120 で 8 分音符 = 0.25 秒、7 拍 = 1.75 秒
    const c = { measures: [{ time: 0, num: 7, den: 8 }, { time: 1.75, num: 4, den: 4 }], params: p120 };
    expect(measureBeat(c, 0.5)?.pos).toBeCloseTo(2 / 7);
  });
});
