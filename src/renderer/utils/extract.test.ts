import { describe, expect, it } from 'vitest';
import { extractUrls, firstUrl, platformFromUrl } from './extract';

describe('extractUrls', () => {
  it('从分享文本中提取链接并去重', () => {
    const text =
      '7.43 复制打开抖音，看看【小张】的作品！ https://v.douyin.com/iAbCdEf/ 好看的视频 https://v.douyin.com/iAbCdEf/';
    expect(extractUrls(text)).toEqual(['https://v.douyin.com/iAbCdEf/']);
  });

  it('多条链接按出现顺序返回', () => {
    const text = '看这个 https://b23.tv/xyz 后面还有 https://example.com/a.mp4。';
    expect(extractUrls(text)).toEqual(['https://b23.tv/xyz', 'https://example.com/a.mp4']);
  });

  it('去除链接尾部中文标点', () => {
    expect(extractUrls('链接是https://example.com/a.mp4。')).toEqual([
      'https://example.com/a.mp4'
    ]);
  });

  it('无链接返回空数组', () => {
    expect(extractUrls('随便说点什么')).toEqual([]);
  });
});

describe('firstUrl', () => {
  it('取第一个链接', () => {
    expect(firstUrl('A https://a.com/1 B https://b.com/2')).toBe('https://a.com/1');
  });
  it('无链接为空串', () => {
    expect(firstUrl('没有链接')).toBe('');
  });
});

describe('platformFromUrl', () => {
  it('识别主流平台', () => {
    expect(platformFromUrl('https://v.douyin.com/x/').label).toBe('抖音');
    expect(platformFromUrl('https://www.bilibili.com/video/BV1/').label).toBe('哔哩哔哩');
    expect(platformFromUrl('https://youtu.be/abc').label).toBe('YouTube');
    expect(platformFromUrl('https://x.com/u/status/1').label).toBe('X / Twitter');
  });
  it('未知来源兜底', () => {
    expect(platformFromUrl('https://example.com/x').key).toBe('generic');
    expect(platformFromUrl('not-a-url').key).toBe('unknown');
  });
});
