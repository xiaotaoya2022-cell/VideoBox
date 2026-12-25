import { describe, expect, it } from 'vitest';
import { classifyAssetMediaKind, normalizeExt } from './assetKind';

describe('classifyAssetMediaKind', () => {
  it('扩展名优先：zip 即使 fileType=video 也判定为 other', () => {
    expect(classifyAssetMediaKind('video', 'zip')).toBe('other');
    expect(classifyAssetMediaKind('video', '7z')).toBe('other');
  });

  it('常见媒体扩展名分类正确', () => {
    expect(classifyAssetMediaKind('', 'mp4')).toBe('video');
    expect(classifyAssetMediaKind('', 'mp3')).toBe('audio');
    expect(classifyAssetMediaKind('', 'webp')).toBe('image');
    expect(classifyAssetMediaKind('', 'srt')).toBe('subtitle');
    expect(classifyAssetMediaKind('', 'md')).toBe('text');
  });

  it('无扩展名时才回退 fileType', () => {
    expect(classifyAssetMediaKind('video', '')).toBe('video');
    expect(classifyAssetMediaKind('text', '')).toBe('text');
    expect(classifyAssetMediaKind('', '')).toBe('other');
  });

  it('normalizeExt 支持纯扩展名和完整路径', () => {
    expect(normalizeExt('MP4')).toBe('mp4');
    expect(normalizeExt('C:\\Users\\a\\b\\file.ZIP')).toBe('zip');
    expect(normalizeExt('foo.tar.gz')).toBe('gz');
  });
});