import { describe, expect, it } from 'vitest';
import { extractMediaContentLength } from './http';

describe('extractMediaContentLength', () => {
  it('拒绝把 403 错误页的 32B 当成视频体积', () => {
    expect(extractMediaContentLength(403, 'application/octet-stream', undefined, '32')).toBeUndefined();
  });

  it('忽略 text/html/json 错误响应', () => {
    expect(extractMediaContentLength(200, 'text/plain; charset=utf-8', undefined, '168')).toBeUndefined();
    expect(extractMediaContentLength(200, 'application/json', undefined, '64')).toBeUndefined();
  });

  it('优先解析 Range 206 的 Content-Range 总长度', () => {
    expect(
      extractMediaContentLength(206, 'video/mp4', 'bytes 0-0/200809369', '1')
    ).toBe(200809369);
  });

  it('支持直接返回 200 的视频完整长度', () => {
    expect(extractMediaContentLength(200, 'video/mp4', undefined, '200809369')).toBe(200809369);
  });

  it('302 重定向不产生体积', () => {
    expect(extractMediaContentLength(302, 'text/plain', undefined, '168')).toBeUndefined();
  });
});