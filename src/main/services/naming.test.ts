import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { dedupePath, renderRelativePath, sanitizeSegment } from './naming';

describe('sanitizeSegment', () => {
  it('非法字符替换为下划线', () => {
    expect(sanitizeSegment('a<b>c:d"e/f\\g|h?i*j')).toBe('a_b_c_d_e_f_g_h_i_j');
  });
  it('控制字符去除', () => {
    expect(sanitizeSegment('ab\u0000\u0001cd')).toBe('abcd');
  });
  it('去掉段尾点与空格', () => {
    expect(sanitizeSegment('hello. ')).toBe('hello');
  });
  it('保留名加前缀', () => {
    expect(sanitizeSegment('CON')).toBe('_CON');
    expect(sanitizeSegment('com1.txt')).toBe('_com1.txt');
  });
  it('超长截断到 120', () => {
    const long = 'x'.repeat(300);
    expect(sanitizeSegment(long).length).toBe(120);
  });
  it('空段回退为占位符', () => {
    expect(sanitizeSegment('')).toBe('_');
    expect(sanitizeSegment('???')).toBe('___');
  });
});

describe('renderRelativePath', () => {
  const base = {
    platform: 'douyin',
    user_name: '作者',
    content: '标题',
    extension: 'mp4'
  };
  it('默认模板渲染', () => {
    const rel = renderRelativePath('{platform}/{user_name}-{content}.{ext}', base);
    expect(rel).toBe(path.join('douyin', '作者-标题.mp4'));
  });
  it('变量缺失渲染为空并清理空段', () => {
    const rel = renderRelativePath('{platform}/{create_time}/{user_name}-{content}.{ext}', base);
    expect(rel).toBe(path.join('douyin', '作者-标题.mp4'));
  });
  it('自动补扩展名', () => {
    const rel = renderRelativePath('{platform}/{content}', base);
    expect(rel).toBe(path.join('douyin', '标题.mp4'));
  });
  it('标题里的非法字符被清洗', () => {
    const rel = renderRelativePath('{platform}/{content}.{ext}', {
      ...base,
      content: 'video: part1?'
    });
    expect(rel).toBe(path.join('douyin', 'video_ part1_.mp4'));
  });
});

describe('dedupePath', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'videobox-naming-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it('不存在时原样返回', () => {
    const p = path.join(dir, 'a.mp4');
    expect(dedupePath(p)).toBe(p);
  });
  it('存在时加 -1 后缀', () => {
    const p = path.join(dir, 'a.mp4');
    fs.writeFileSync(p, 'x');
    expect(dedupePath(p)).toBe(path.join(dir, 'a-1.mp4'));
  });
  it('连续去重', () => {
    fs.writeFileSync(path.join(dir, 'a.mp4'), 'x');
    fs.writeFileSync(path.join(dir, 'a-1.mp4'), 'x');
    expect(dedupePath(path.join(dir, 'a.mp4'))).toBe(path.join(dir, 'a-2.mp4'));
  });
});
