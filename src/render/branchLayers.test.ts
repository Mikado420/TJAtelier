import { describe, expect, it } from 'vitest';
import { branchLayers } from './atelier';

const M = 'rgba(119,36,102,0.9)';
const E = 'rgba(43,82,103,0.9)';

describe('分岐のレーンの色の重ね方', () => {
  it('上がるとき: 前の色の上に新しい色を濃くしていく', () => {
    expect(branchLayers(0, 2, 0.25)).toEqual([[M, 0.25]]);
    expect(branchLayers(1, 2, 0.25)).toEqual([[E, 1], [M, 0.25]]);
  });
  it('下がるとき: 逆に、新しい色の上に前の色を重ねて薄くしていく', () => {
    expect(branchLayers(2, 0, 0.25)).toEqual([[M, 0.75]]);
    expect(branchLayers(2, 1, 0.25)).toEqual([[E, 1], [M, 0.75]]);
  });
  it('切り替え前と後', () => {
    expect(branchLayers(2, 0, 0)).toEqual([[M, 1]]);
    expect(branchLayers(2, 0, 1)).toEqual([]);
    expect(branchLayers(0, 2, 1)).toEqual([[M, 1]]);
  });
});
