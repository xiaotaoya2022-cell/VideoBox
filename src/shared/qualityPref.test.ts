import { describe, expect, it } from 'vitest';
import { pickPreferredVariantIndex, type Variant } from './types';

function v(quality: string, ext = 'mp4'): Variant {
  return { quality, ext, url: `https://example.com/${quality}.${ext}`, engine: 'direct' };
}

describe('pickPreferredVariantIndex', () => {
  const variants = [v('4K'), v('2K'), v('1080P'), v('720P'), v('540P')];

  it('best 回退到第 0 档', () => {
    expect(pickPreferredVariantIndex(variants, 'best')).toBe(0);
    expect(pickPreferredVariantIndex(variants)).toBe(0);
  });

  it('按清晰度精确匹配 4K / 2K / 1080P / 720P / 540P', () => {
    expect(pickPreferredVariantIndex(variants, '4k')).toBe(0);
    expect(pickPreferredVariantIndex(variants, '2k')).toBe(1);
    expect(pickPreferredVariantIndex(variants, '1080p')).toBe(2);
    expect(pickPreferredVariantIndex(variants, '720p')).toBe(3);
    expect(pickPreferredVariantIndex(variants, '540p')).toBe(4);
  });

  it('目标档位不存在时回退到最高画质', () => {
    const only1080 = [v('1080P'), v('720P')];
    expect(pickPreferredVariantIndex(only1080, '4k')).toBe(0);
    expect(pickPreferredVariantIndex(only1080, '2k')).toBe(0);
    expect(pickPreferredVariantIndex(only1080, '540p')).toBe(0);
  });

  it('audio 优先命中音频轨', () => {
    const withAudio = [v('4K'), v('Audio', 'm4a')];
    expect(pickPreferredVariantIndex(withAudio, 'audio')).toBe(1);
    expect(pickPreferredVariantIndex(variants, 'audio')).toBe(0);
  });

  it('空列表返回 0', () => {
    expect(pickPreferredVariantIndex([], '1080p')).toBe(0);
  });
});