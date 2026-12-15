import { describe, expect, it } from 'vitest';
import { DEFAULT_PROFILE } from '../render/frame';
import { plateDan, plateHtml, plateStyle, plateTitleColors } from './atelierPlate';

const P = (p: Partial<typeof DEFAULT_PROFILE>) => plateStyle(p);

describe('ネームプレート', () => {
  it('称号の色', () => {
    expect(plateTitleColors(P({ titleStyle: 'wood' }))).toEqual(['#d9a066', '#8a5428']);
    expect(plateTitleColors(P({ titleStyle: 'gold' }))).toEqual(['#ffe07a', '#c98a12']);
    expect(plateTitleColors(P({ titleStyle: 'purple' }))).toEqual(['#b157ff', '#6b1fd6']);
    // 好きな色: 明るい方は白へ 30%、暗い方は黒へ 35%
    expect(plateTitleColors(P({ titleStyle: 'goldc', titleColor: '#000000' }))).toEqual(['#4d4d4d', '#000000']);
    expect(plateTitleColors(P({ titleStyle: 'purplec', titleColor: '#ffffff' }))).toEqual(['#ffffff', '#a6a6a6']);
    expect(plateTitleColors(P({ titleStyle: 'goldc', titleColor: '#2E9BFF' }))).toEqual(['#6db9ff', '#1e65a6']);
    // 色が正しくなければ、元の金・紫
    expect(plateTitleColors(P({ titleStyle: 'goldc', titleColor: 'red' }))).toEqual(['#ffe07a', '#c98a12']);
    expect(plateTitleColors(P({ titleStyle: 'purplec', titleColor: '#12345' }))).toEqual(['#b157ff', '#6b1fd6']);
  });

  it('段位を出す・出さない、3 字までに切る', () => {
    expect(plateDan(P({ danOn: false, dan: '初段' }))).toBe('');
    expect(plateDan(P({ danOn: true, dan: '初段' }))).toBe('初段');
    expect(plateDan(P({ danOn: true, dan: '  ' }))).toBe('');
    expect(plateDan(P({ danOn: true, dan: ' 十段以上 ' }))).toBe('十段以');
    expect(plateDan(P({ danOn: true, dan: '👑段位' }))).toBe('👑段位');
  });

  it('HTML', () => {
    const h = plateHtml('<名前>', 'A&B', { titleStyle: 'wood' });
    expect(h).toContain('class="atnp"');
    expect(h).toContain('--t1:#d9a066;--t2:#8a5428');
    expect(h).toContain('<small>A&amp;B</small>');
    expect(h).toContain('<b>&lt;名前&gt;</b>');
    expect(h).not.toContain('<em');
    const d = plateHtml('n', 't', { danOn: true, dan: '名人', danFrame: 'rainbow', danPass: 'gold' });
    expect(d).toContain('class="atnp dan"');
    expect(d).toContain('--fr:linear-gradient(90deg, #ff5a5a, #ffd84a, #5ae07a, #4ab8ff, #b46bff)');
    expect(d).toContain('<span class="gold">名人</span>');
    const s = plateHtml('n', 't', { danOn: true, dan: '初段', danFrame: 'silver', danPass: 'red' });
    expect(s).toContain('--fr:#b8c4ca');
    expect(s).toContain('<span class="">初段</span>');
    // 初期値は紫の称号・段位なし
    expect(plateHtml('n', 't')).toContain('--t1:#b157ff;--t2:#6b1fd6');
  });
});
