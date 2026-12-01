import { describe, expect, it } from 'vitest';
import {
  aggregateByDomain,
  parseNetscape,
  pickCookiesForHost,
  renderNetscape,
  writeTempCookieFile
} from './cookies';

const SAMPLE = `# Netscape HTTP Cookie File
.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\tabc123
.douyin.com\tTRUE\t/\tFALSE\t0\tttwid\txyz789
#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1799999999\tLOGIN_TOKEN\tsecret_value
`;

describe('parseNetscape', () => {
  it('解析常规行与 #HttpOnly_ 行', () => {
    const lines = parseNetscape(SAMPLE);
    expect(lines.length).toBe(3);
    expect(lines[0]).toMatchObject({ domain: 'bilibili.com', name: 'SESSDATA', value: 'abc123', secure: true });
    expect(lines[2].httpOnly).toBe(true);
    expect(lines[2].domain).toBe('youtube.com');
  });
  it('忽略注释与坏行', () => {
    const lines = parseNetscape('# 注释\n\n\tnot\ta\tcookie\n');
    expect(lines.length).toBe(0);
  });
});

describe('aggregateByDomain / renderNetscape', () => {
  it('聚合并可往返渲染', () => {
    const agg = aggregateByDomain(parseNetscape(SAMPLE));
    expect(agg['bilibili.com']).toBe('SESSDATA=abc123');
    expect(Object.keys(agg).sort()).toEqual(['bilibili.com', 'douyin.com', 'youtube.com']);
    const text = renderNetscape(agg);
    const reparsed = parseNetscape(text);
    expect(reparsed.length).toBe(3);
    const agg2 = aggregateByDomain(reparsed);
    expect(agg2['douyin.com']).toBe('ttwid=xyz789');
    expect(agg2['youtube.com']).toBe('LOGIN_TOKEN=secret_value');
  });
});

describe('pickCookiesForHost', () => {
  it('含父域匹配', () => {
    const cookies = { 'bilibili.com': 'a=1', 'douyin.com': 'b=2' };
    expect(pickCookiesForHost(cookies, 'www.bilibili.com')).toEqual({ 'bilibili.com': 'a=1' });
    expect(pickCookiesForHost(cookies, 'bilibili.com')).toEqual({ 'bilibili.com': 'a=1' });
    expect(pickCookiesForHost(cookies, 'example.com')).toEqual({});
  });
});

describe('writeTempCookieFile', () => {
  it('无 cookie 返回 undefined', () => {
    expect(writeTempCookieFile({})).toBeUndefined();
    expect(writeTempCookieFile(undefined as unknown as Record<string, string>)).toBeUndefined();
  });
});
