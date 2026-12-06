import { describe, expect, it } from 'vitest';
import type { Note } from '../chart/types';
import { buildAutoEvents } from '../play/auto';
import { BIG_WAIT, CLEAR_LINE, Game, WINDOW, scoreBase } from './game';

const note = (type: Note['type'], time: number, extra: Partial<Note> = {}): Note =>
  ({ type, time, bpm: 120, scroll: 1, gogo: false, ...extra });

/** オートで最後まで叩く（split より前は、途中から始めたときと同じく先に済ませる） */
function play(notes: Note[], split = -Infinity) {
  const g = new Game(notes);
  const ev = buildAutoEvents(notes);
  for (const e of ev) {
    if (e.t >= split) break;
    g.update(e.t);
    g.hit(e.kind, e.t);
  }
  g.update(split);
  for (const e of ev) {
    if (e.t < split) continue;
    g.update(e.t);
    g.hit(e.kind, e.t);
  }
  g.update(1e9);
  return g;
}

describe('点数とゲージ', () => {
  it('初項 = (100 万 − 風船の総打数 × 100) ÷ 最大コンボ数 を 10 の位で切り上げ', () => {
    expect(scoreBase(3, 0)).toBe(333340);
    // (1,000,000 − 2,000) ÷ 800 = 1247.5 → 1250
    expect(scoreBase(800, 20)).toBe(1250);
  });

  it('全部「良」で 最大コンボ × 初項 ＋ 風船の打数 × 100', () => {
    const notes = [note('don', 1), note('ka', 1.5), note('balloon', 2, { endTime: 3, hits: 10 }), note('don', 4)];
    const g = play(notes);
    expect(g.stats.maxCombo).toBe(3);
    expect(g.stats.score).toBe(3 * g.base + 10 * 100);
  });

  it('全部「良」なら 6 割でクリア、7.5 割で満タン', () => {
    const notes = Array.from({ length: 100 }, (_, i) => note('don', 1 + i * 0.25));
    const g = new Game(notes);
    for (let i = 0; i < 100; i++) {
      g.hit('don', notes[i].time);
      if (i === 59) expect(g.stats.gauge).toBeCloseTo(CLEAR_LINE, 6);
      if (i === 74) expect(g.stats.gauge).toBe(100);
    }
  });

  it('途中から始めても、最後のコンボ・点数・ゲージは最初からと同じ', () => {
    const notes = [note('don', 1), note('roll', 1.5, { endTime: 2.5 }), note('ka', 3), note('balloon', 3.5, { endTime: 4.5, hits: 8 }), note('don', 5)];
    const a = play(notes);
    const b = play(notes, 3.95);
    expect(b.stats.maxCombo).toBe(a.stats.maxCombo);
    expect(b.stats.score).toBe(a.stats.score);
    expect(b.stats.gauge).toBe(a.stats.gauge);
  });
});

describe('オートで連打・風船のすぐ後のドン', () => {
  for (const gap of [0, 0.02, 0.05, 0.08, 0.1]) {
    it(`連打の終わりの ${gap * 1000}ms 後のドンも「良」`, () => {
      const g = play([note('roll', 1, { endTime: 2 }), note('don', 2 + gap), note('bigRoll', 3, { endTime: 3.5 }), note('bigDon', 3.5 + gap)]);
      expect(g.stats.good).toBe(2);
      expect(g.stats.ok).toBe(0);
      expect(g.stats.bad).toBe(0);
    });
    it(`風船の終わりの ${gap * 1000}ms 後のドンも「良」（風船は割れる）`, () => {
      const g = play([note('balloon', 1, { endTime: 2, hits: 10 }), note('don', 2 + gap)]);
      expect(g.stats.good).toBe(1);
      expect(g.stats.ok).toBe(0);
      expect(g.stats.score).toBe(g.base + 10 * 100);
    });
  }
});

describe('判定幅の境界', () => {
  const cases: [number, string][] = [
    [0, 'good'],
    [0.031, 'good'], [0.032, 'good'], [0.033, 'ok'],
    [0.074, 'ok'], [0.075, 'ok'], [0.076, 'bad'],
    [0.113, 'bad'], [0.114, 'bad'], [0.115, 'none'],
  ];
  for (const [d, want] of cases) {
    for (const sign of [1, -1]) {
      const dt = sign * d;
      it(`${dt >= 0 ? '+' : ''}${Math.round(dt * 1000)}ms → ${want}`, () => {
        const g = new Game([note('don', 1)]);
        const r = g.hit('don', 1 + dt);
        if (want === 'none') {
          expect(r.type).toBe('none');
          expect(g.states[0].done).toBe(false);
        } else {
          expect(r).toMatchObject({ type: 'judged', judge: want });
          expect(g.states[0].judge).toBe(want);
        }
      });
    }
  }

  it('幅は ±32 / 75 / 114ms', () => {
    expect(WINDOW).toEqual({ good: 0.032, ok: 0.075, bad: 0.114 });
  });
});

describe('色違いの打撃', () => {
  it('カッでドンを叩いても判定せず、ノーツは残る', () => {
    const g = new Game([note('don', 1)]);
    const r = g.hit('ka', 1);
    expect(r).toEqual({ type: 'none', nearest: null, wrongColor: true });
    expect(g.states[0].done).toBe(false);
    expect(g.stats).toMatchObject({ good: 0, ok: 0, bad: 0, combo: 0 });
    expect(g.taps.wrongColor).toBe(1);
    expect(g.hit('don', 1.01)).toMatchObject({ type: 'judged', judge: 'good' });
  });

  it('ドンとカッが並んでいても、叩いた色のノーツに当たる', () => {
    const g = new Game([note('don', 1), note('ka', 1.05)]);
    expect(g.hit('ka', 1)).toMatchObject({ type: 'judged', judge: 'ok' });
    expect(g.states[1].done).toBe(true);
    expect(g.states[0].done).toBe(false);
  });

  it('判定幅の外の色違いは取り違えに数えない', () => {
    const g = new Game([note('don', 1)]);
    expect(g.hit('ka', 1.2)).toMatchObject({ type: 'none', wrongColor: false });
  });
});

describe('大音符の両手打ち', () => {
  it('待つ時間は 50ms', () => {
    expect(BIG_WAIT).toBe(0.05);
  });

  it('50ms 以内の同じ色の 2 打目は次のノーツに使わない', () => {
    const g = new Game([note('bigDon', 1), note('don', 1.1)]);
    expect(g.hit('don', 1)).toMatchObject({ type: 'judged', judge: 'good' });
    expect(g.hit('don', 1.03)).toEqual({ type: 'big' });
    expect(g.states[1].done).toBe(false);
    expect(g.hit('don', 1.1)).toMatchObject({ type: 'judged', judge: 'good' });
    expect(g.stats.combo).toBe(2);
  });

  it('ちょうど 50ms も両手打ち', () => {
    const g = new Game([note('bigDon', 1), note('don', 1.2)]);
    g.hit('don', 1);
    expect(g.hit('don', 1.05)).toEqual({ type: 'big' });
  });

  it('50ms を過ぎた 2 打目は次のノーツを判定する', () => {
    const g = new Game([note('bigDon', 1), note('don', 1.1)]);
    g.hit('don', 1);
    expect(g.hit('don', 1.051)).toMatchObject({ type: 'judged', judge: 'ok' });
    expect(g.states[1].done).toBe(true);
  });

  it('次の音符のほうが近い打撃は次の音符を判定する', () => {
    const g = new Game([note('bigDon', 1), note('don', 1.04)]);
    g.hit('don', 1);
    expect(g.hit('don', 1.03)).toMatchObject({ type: 'judged', judge: 'good' });
  });

  it('色違いの 2 打目は両手打ちにしない', () => {
    const g = new Game([note('bigDon', 1), note('ka', 1.06)]);
    g.hit('don', 1);
    expect(g.hit('ka', 1.03)).toMatchObject({ type: 'judged', judge: 'good' });
  });

  it('普通の音符の後は待たない', () => {
    const g = new Game([note('don', 1), note('don', 1.06)]);
    g.hit('don', 1);
    expect(g.hit('don', 1.03)).toMatchObject({ type: 'judged', judge: 'good' });
  });

  it('不可で叩いた大音符の後は待たない', () => {
    const g = new Game([note('bigDon', 1), note('don', 1.15)]);
    expect(g.hit('don', 1.1)).toMatchObject({ type: 'judged', judge: 'bad' });
    expect(g.hit('don', 1.12)).toMatchObject({ type: 'judged', judge: 'good' });
  });
});

describe('連打・風船が終わる時刻', () => {
  it('終わりの時刻を過ぎたフレームで done になる（並びが時刻順でなくても）', () => {
    const notes = [
      note('roll', 1, { endTime: 5 }),
      note('balloon', 2, { endTime: 3, hits: 99 }),
      note('bigRoll', 2.5, { endTime: 2.5 }),
      note('don', 4),
      note('bigRoll', 6, { endTime: 7 }),
    ];
    const g = new Game(notes);
    const long = g.states.filter((s) => s.note.type !== 'don');
    const doneAt = new Map<typeof long[number], number>();
    for (let t = 0; t <= 8; t += 0.25) {
      g.update(t);
      for (const s of long) if (s.done && !doneAt.has(s)) doneAt.set(s, t);
    }
    // 前の実装と同じく now > endTime（ちょうどの時刻ではまだ）
    expect(long.map((s) => doneAt.get(s))).toEqual([5.25, 3.25, 2.75, 7.25]);
  });

  it('風船を割ったものは、そのまま done のまま', () => {
    const g = play([note('balloon', 1, { endTime: 2, hits: 3 }), note('roll', 3, { endTime: 4 })]);
    expect(g.states.every((s) => s.done)).toBe(true);
  });
});
