import { describe, expect, it } from 'vitest';
import { parseTJA } from './tja';
import { writeTJA } from './tjaWrite';
import { TICK_VER, toPlayable, TPB_V2, upgradeTicks, type EChart, type ENote } from './model';

const tja = (body: string) => `TITLE:t\nBPM:200\nOFFSET:0\nCOURSE:Oni\nLEVEL:1\n#START\n${body}\n#END\n`;
const rnd = (s: number) => () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
const dense = (n: number, seed: number) => { const r = rnd(seed); let s = ''; for (let i = 0; i < n; i++) s += r() < 0.3 ? (r() < 0.5 ? '1' : '2') : '0'; return s; };
const times = (c: EChart) => toPlayable(c, c.courses[0]).notes.map((n) => n.time);

describe('とても細かい譜面も、書き出して読み直すと同じ', () => {
  for (const [name, body] of [
    ['1 小節に 40000 文字', `${dense(40000, 3)},\n1111,`],
    ['1/1024 の小節に 300 文字', `#MEASURE 1/1024\n${dense(300, 5)},\n#MEASURE 4/4\n1111,`],
    ['1/1024 の小節に 2000 文字', `#MEASURE 1/1024\n${dense(2000, 7)},\n#MEASURE 4/4\n1111,`],
  ] as const) {
    it(`${name}: 音符が消えず、時刻も同じ`, () => {
      const a = parseTJA(tja(body));
      const b = parseTJA(writeTJA(a));
      const ta = times(a), tb = times(b);
      expect(tb.length).toBe(ta.length);
      ta.forEach((t, i) => expect(Math.abs(t - tb[i])).toBeLessThan(1e-6));
    });
  }
  it('1000・512・1024・9・11・13・17 分割は、同じ文字数で書き出す', () => {
    for (const n of [1000, 512, 1024, 9, 11, 13, 17, 997]) {
      const line = '1' + '0'.repeat(n - 2) + '2';
      const out = writeTJA(parseTJA(tja(`${line},\n1111,`)));
      expect(out).toContain(`\n${line},\n`);
    }
  });
});

describe('前の版（1 拍 6720 tick）で保存した譜面を直す', () => {
  it('割り切れない 1/9 の小節があっても、元のテキストを読み直したのと同じ .tja になる', () => {
    const text = tja('1111,\n#MEASURE 1/9\n111,\n#MEASURE 4/4\n1212,');
    const now = parseTJA(text);
    const M = TPB_V2 * 4;
    const L9 = Math.round(M / 9);
    const old: EChart = {
      ...now, tv: 2,
      courses: [{
        ...now.courses[0],
        notes: ([] as ENote[]).concat(
          [0, 1, 2, 3].map((k) => ({ tick: (k * M) / 4, type: 'don' as const })),
          [0, 1, 2].map((k) => ({ tick: M + Math.round((k * L9) / 3), type: 'don' as const })),
          [0, 1, 2, 3].map((k) => ({ tick: M + L9 + (k * M) / 4, type: k % 2 ? 'ka' as const : 'don' as const })),
        ),
        events: [{ tick: M, kind: 'measure', num: 1, den: 9 }, { tick: M + L9, kind: 'measure', num: 4, den: 4 }],
      }],
    };
    upgradeTicks(old);
    expect(old.tv).toBe(TICK_VER);
    expect(writeTJA(old)).toBe(writeTJA(now));
    times(old).forEach((t, i) => expect(t).toBeCloseTo(times(now)[i], 4));
  });
});
