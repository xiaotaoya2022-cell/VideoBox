import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { dedupePath, insertSubfolder, renderRelativePath, sanitizeSegment } from './naming';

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
  it('超长截断时保留结尾扩展名', () => {
    const long = '很长的标题'.repeat(40) + '.mp4';
    const out = sanitizeSegment(long);
    expect(out.length).toBeLessThanOrEqual(120);
    expect(out.endsWith('.mp4')).toBe(true);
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
  it('超长标题（正文含点号）截断后仍保留真实扩展名', () => {
    const content =
      '跑马灯 & 冲击波效果怎么做？ iOS 27.3 加入了屏幕边缘的跑马灯光效，也让我想起用 Dia 时，每次打开主页都会出现的光环冲击效果，'.repeat(
        4
      );
    const rel = renderRelativePath('{platform}/{user_name}-{content}.{ext}', { ...base, content });
    expect(path.extname(rel).toLowerCase()).toBe('.mp4');
    expect(path.basename(rel).endsWith('.mp4')).toBe(true);
    expect(path.basename(rel).length).toBeLessThanOrEqual(124);
  });
});

describe('insertSubfolder', () => {
  it('平台段之后插入作品文件夹', () => {
    const rel = path.join('douyin', '作者-标题.webp');
    expect(insertSubfolder(rel, 'douyin', '标题')).toBe(path.join('douyin', '标题', '作者-标题.webp'));
  });
  it('自定义模板含多级目录时也插在平台段之后', () => {
    const rel = path.join('douyin', '2026-12', '作者-标题.webp');
    expect(insertSubfolder(rel, 'douyin', '我的图文')).toBe(path.join('douyin', '我的图文', '2026-12', '作者-标题.webp'));
  });
  it('模板没有平台段时自动补上平台目录', () => {
    expect(insertSubfolder('标题.webp', 'douyin', '标题')).toBe(path.join('douyin', '标题', '标题.webp'));
  });
  it('作品名中的非法字符会被清洗', () => {
    expect(insertSubfolder(path.join('douyin', 'a.webp'), 'douyin', 'part:1?')).toBe(
      path.join('douyin', 'part_1_', 'a.webp')
    );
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
