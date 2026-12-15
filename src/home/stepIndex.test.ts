import { describe, expect, it } from 'vitest';
import { stepIndex } from './stepIndex';

describe('曲えらびの 1 曲送り', () => {
  it('途中ではそのまま送る', () => {
    expect(stepIndex(2, 1, 5)).toBe(3);
    expect(stepIndex(2, -1, 5)).toBe(1);
  });
  it('末尾の次は先頭、先頭の前は末尾', () => {
    expect(stepIndex(4, 1, 5)).toBe(0);
    expect(stepIndex(0, -1, 5)).toBe(4);
  });
  it('1 曲だけなら動かない', () => {
    expect(stepIndex(0, 1, 1)).toBe(0);
    expect(stepIndex(0, -1, 1)).toBe(0);
  });
  it('選んでいなければ先頭', () => {
    expect(stepIndex(-1, 1, 5)).toBe(0);
    expect(stepIndex(-1, -1, 5)).toBe(0);
  });
});
