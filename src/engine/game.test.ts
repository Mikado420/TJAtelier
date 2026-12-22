import { describe, expect, it } from 'vitest';
import type { Note } from '../chart/types';
import { buildAutoEvents } from '../play/auto';
import { BIG_WAIT, Game, WINDOW, clearLine, gaugeRule, scoreBase } from './game';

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
  it('初項 = (100 万 − 風船の打数 × 100 − 連打の秒数 × 16.6 × 100) ÷ 音符の数 を 10 の位で切り上げ', () => {
    expect(scoreBase(3, 0)).toBe(333340);
    // (1,000,000 − 2,000) ÷ 800 = 1247.5 → 1250
    expect(scoreBase(800, 20)).toBe(1250);
    // (1,000,000 − 0 − 2 × 16.6 × 100) ÷ 500 = 1993.36 → 2000
    expect(scoreBase(500, 0, 2)).toBe(2000);
  });

  it('全部「良」で 最大コンボ × 初項 ＋ 風船の打数 × 100。初項は連打の長さと風船を見込む', () => {
    const notes = [note('don', 1), note('ka', 1.5), note('balloon', 2, { endTime: 3, hits: 10 }), note('roll', 3.5, { endTime: 4 }), note('don', 4.5)];
    const g = play(notes);
    expect(g.base).toBe(scoreBase(3, 10, 0.5));
    expect(g.stats.maxCombo).toBe(3);
    expect(g.stats.score).toBe(3 * g.base + 10 * 100 + g.stats.rolls * 100);
  });

  it('風船の打数は、決められた打数と 1 秒 16.6 打 × 長さの小さいほう', () => {
    const g = new Game([note('don', 1), note('balloon', 2, { endTime: 2.5, hits: 30 })]);
    expect(g.base).toBe(scoreBase(1, 8));
  });

  it('大連打も 1 打 100 点', () => {
    const g = new Game([note('bigRoll', 1, { endTime: 2 })]);
    g.update(1.5);
    g.hit('don', 1.5);
    expect(g.stats.score).toBe(100);
  });

  it('クリアの線は難易度で決まる（★11 以上は★で上がる）', () => {
    expect([clearLine('Easy', 5), clearLine('Normal', 7), clearLine('Hard', 8), clearLine('Oni', 10), clearLine('Edit', 9)]).toEqual([60, 70, 70, 80, 80]);
    expect([clearLine('Oni', 11), clearLine('Oni', 12), clearLine('Oni', 13), clearLine('Oni', 15)]).toEqual([88, 92, 96, 96]);
    expect(new Game([], { name: 'Easy', level: 3 }).clearLine).toBe(60);
  });

  it('★9 以上: 全部「良」なら音符の 75% ほどで満タン、不可は良の 2 倍減る', () => {
    expect(gaugeRule(10)).toEqual({ fullAt: 75, damage: 2 });
    const notes = Array.from({ length: 100 }, (_, i) => note('don', 1 + i * 0.25));
    const g = new Game(notes, { name: 'Oni', level: 9 });
    // 1 つ 1.3333（小数第 4 位で切り捨て）なので、75 個では 99.9975 で、76 個目で満タン
    for (let i = 0; i < 75; i++) g.hit('don', notes[i].time);
    expect(g.stats.gauge).toBe(99.9975);
    g.hit('don', notes[75].time);
    expect(g.stats.gauge).toBe(100);
    g.update(notes[76].time + 0.2);
    expect(g.stats.gauge).toBeCloseTo(100 - 2.6666, 4);
  });

  it('★8 以下: 70.7%（★8 は 70%）で満タン、不可は良の 0.625 倍', () => {
    expect(gaugeRule(5)).toEqual({ fullAt: 70.7, damage: 0.625 });
    expect(gaugeRule(8)).toEqual({ fullAt: 70, damage: 0.625 });
    const notes = Array.from({ length: 100 }, (_, i) => note('don', 1 + i * 0.25));
    const g = new Game(notes, { name: 'Normal', level: 6 });
    g.hit('don', notes[0].time);
    const unit = g.stats.gauge;
    expect(unit).toBeCloseTo(100 / 70.7, 3);
    g.update(notes[1].time + 0.2);
    expect(g.stats.gauge).toBeCloseTo(unit - unit * 0.625, 3);
  });

  it('分岐: 初項は達人の道で、ゲージは叩いた音符の分岐の道の音符の数で数える', () => {
    const notes = [
      note('don', 1), note('don', 1.5),
      ...[0, 1].map((i) => note('don', 3 + i * 0.5, { sec: 0, br: 0 })),
      ...[0, 1, 2, 3, 4, 5].map((i) => note('don', 3 + i * 0.25, { sec: 0, br: 2 })),
    ];
    const g = new Game(notes, { name: 'Oni', level: 10, branches: [{ start: 3, end: 5, judge: 2, type: 'p', x: 101, y: 102 }] });
    expect(g.base).toBe(scoreBase(8, 0));
    g.hit('don', 1);
    // 普通の道は 4 個 → 1 つ 100 ÷ (4 × 0.75)
    expect(g.stats.gauge).toBeCloseTo(33.3333, 4);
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
    [0.107, 'bad'], [0.108, 'bad'], [0.109, 'none'],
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

  it('幅は ±32 / 75 / 108ms', () => {
    expect(WINDOW).toEqual({ good: 0.032, ok: 0.075, bad: 0.108 });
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
