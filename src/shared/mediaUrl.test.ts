import { describe, expect, it } from 'vitest';
import { normalizeCoverUrl } from './mediaUrl';

describe('normalizeCoverUrl', () => {
  it('把 http 封面升级为 https（B 站等平台）', () => {
    expect(normalizeCoverUrl('http://i1.hdslb.com/bfs/archive/a.jpg')).toBe('https://i1.hdslb.com/bfs/archive/a.jpg');
    expect(normalizeCoverUrl('HTTP://example.com/a.png')).toBe('https://example.com/a.png');
  });

  it('协议相对地址补全 https', () => {
    expect(normalizeCoverUrl('//i2.hdslb.com/a.jpg')).toBe('https://i2.hdslb.com/a.jpg');
  });

  it('https 地址保持原样，空值返回 null', () => {
    expect(normalizeCoverUrl('https://p1.douyinpic.com/a.jpg?x=1')).toBe('https://p1.douyinpic.com/a.jpg?x=1');
    expect(normalizeCoverUrl('')).toBeNull();
    expect(normalizeCoverUrl(null)).toBeNull();
    expect(normalizeCoverUrl(undefined)).toBeNull();
  });
});