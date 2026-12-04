import { describe, expect, it } from 'vitest';
import { parseTJA } from '../chart/tja';
import { writeTJA } from '../chart/tjaWrite';
import { toPlayable, TPB, type EChart } from '../chart/model';
import { applyStrobe, strobeCount, strobeInfo, strobeN, type StrobeOpts } from './strobe';

const M = TPB * 4;
const head = 'TITLE:t\nBPM:120\nCOURSE:Oni\nLEVEL:1\n#START\n';
const opt = (o: Partial<StrobeOpts> = {}): StrobeOpts => ({ kind: 'bar', fps: 60, from: 120, to: 120, mode: 'linear', digits: 3, ...o });
const body = (ch: EChart) => {
  const t = writeTJA(ch);
  return t.slice(t.indexOf('#START') + 7, t.indexOf('#END')).trim().split('\n');
};
const noteTimes = (ch: EChart) => toPlayable(ch, ch.courses[0]).notes.map((n) => Number(n.time.toFixed(6)));
const barTimes = (ch: EChart) => toPlayable(ch, ch.courses[0]).bars.map((b) => Number(b.time.toFixed(6)));

describe('ストロボ', () => {
  it('N = round(240 ÷ BPM × fps)。#SCROLL = N で約 1 本、N/2 で約 2 本', () => {
    expect(strobeN(120, 60)).toBe(120);
    expect(strobeN(150, 60)).toBe(96);
    expect(strobeN(155, 60)).toBe(93);
    expect(Math.floor(strobeCount(96, 96))).toBe(1);
    expect(Math.floor(strobeCount(96, 48))).toBe(2);
  });

  it('小節の前半（中に音符あり）: 小節の後ろに #DELAY -2、1/120 を 60 コマ、#DELAY 1 で戻す。元の音符の時刻は変わらない', () => {
    const ch = parseTJA(`${head}1020112011210120,\n1000,\n#END\n`);
    const before = noteTimes(ch);
    const r = applyStrobe(ch.courses[0], 0, M / 2, 120, opt());
    expect(r).toEqual({ delay: true, frames: 60 });
    const lines = body(ch);
    expect(lines[0]).toBe('1020112011210120,');
    expect(lines.slice(1, 5)).toEqual(['#MEASURE 1/120', '#SCROLL 120', '#DELAY -2', '0,']);
    expect(lines).not.toContain('#BARLINEON');
    expect(lines.filter((l) => l === '0,').length).toBe(60);
    const tail = lines.slice(lines.lastIndexOf('0,') + 1);
    expect(tail).toEqual(['#MEASURE 4/4', '#SCROLL 1', '#DELAY 1', '1,']);
    expect(noteTimes(ch)).toEqual(before);
    // ストロボの小節線は 1/60 秒ごと
    const bars = [...new Set(barTimes(ch).filter((t) => t >= 0 && t < 1))].sort((a, b) => a - b);
    expect(bars.length).toBe(60);
    expect(bars[1] - bars[0]).toBeCloseTo(1 / 60, 6);
  });

  it('小節の後半: #DELAY -1 だけ（後ろの #DELAY は無い）', () => {
    const ch = parseTJA(`${head}1020112011210120,\n1000,\n#END\n`);
    const before = noteTimes(ch);
    applyStrobe(ch.courses[0], M / 2, M, 120, opt());
    const lines = body(ch);
    expect(lines.filter((l) => l.startsWith('#DELAY'))).toEqual(['#DELAY -1']);
    expect(noteTimes(ch)).toEqual(before);
  });

  it('両端にだけ音符: #DELAY を使わず、範囲をストロボの小節にする。左の端の音符の所は元の #SCROLL', () => {
    const ch = parseTJA(`${head}1000000010000000,\n1000,\n#END\n`);
    const before = noteTimes(ch);
    const r = applyStrobe(ch.courses[0], 0, M / 2, 120, opt({ from: 60, to: 60 }));
    expect(r?.delay).toBe(false);
    const lines = body(ch);
    expect(lines.slice(0, 3)).toEqual(['#MEASURE 1/120', '#SCROLL 1', '1,']);
    expect(lines[3]).toBe('#SCROLL 60');
    expect(lines.some((l) => l.startsWith('#DELAY'))).toBe(false);
    // 範囲の後ろは小節の残り（2/4）で、元の音符が頭に来る
    const rest = lines.indexOf('#MEASURE 2/4');
    expect(rest).toBeGreaterThan(0);
    expect(lines.slice(rest, rest + 4)).toEqual(['#MEASURE 2/4', '#SCROLL 1', '#BARLINEOFF', '1,']);
    expect(noteTimes(ch)).toEqual(before);
  });

  it('本数: 開始値・終了値は見える本数。#SCROLL = N ÷ 本数で、本数は等差', () => {
    const ch = parseTJA(`${head}1000000000000000,\n#END\n`);
    const c = ch.courses[0];
    applyStrobe(c, 0, M, 120, opt({ from: 2, to: 1, mode: 'count', digits: 6 }));
    const vs = c.events.filter((e) => e.kind === 'scroll').map((e) => (e as { value: number }).value);
    // 左の端の音符（元の値 1）と、後ろで戻す値を除く
    const ks = vs.slice(1, -1).map((v) => 120 / v);
    expect(ks[ks.length - 1]).toBeCloseTo(1, 6);
    const d1 = ks[1] - ks[0];
    const d2 = ks[ks.length - 1] - ks[ks.length - 2];
    expect(d1).toBeCloseTo(d2, 6);
    expect(vs[vs.length - 2]).toBe(120);
  });

  it('BPM 155 は N = 93。割り切れない残りはプラスの #DELAY で埋め、後ろの音符の時刻は変わらない', () => {
    const ch = parseTJA(`TITLE:t\nBPM:155\nCOURSE:Oni\nLEVEL:1\n#START\n1011,\n1000,\n#END\n`);
    const before = noteTimes(ch);
    const info = strobeInfo(ch.courses[0], 0, M, 155, opt({ from: 93, to: 93 }));
    expect(info?.ns).toEqual([93]);
    expect(info?.delay).toBe(true);
    applyStrobe(ch.courses[0], 0, M, 155, opt({ from: 93, to: 93 }));
    expect(noteTimes(ch)).toEqual(before);
    expect(body(ch)).toContain('#MEASURE 1/93');
  });

  it('連打: コマごとに短い連打を置き、小節線は出さない', () => {
    const ch = parseTJA(`${head}0000,\n1000,\n#END\n`);
    applyStrobe(ch.courses[0], 0, M / 4, 120, opt({ kind: 'roll' }));
    const rolls = ch.courses[0].notes.filter((n) => n.type === 'roll');
    expect(rolls.length).toBe(30);
    expect(body(ch)).toContain('#BARLINEOFF');
  });
});
