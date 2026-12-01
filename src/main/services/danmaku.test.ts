import { describe, expect, it } from 'vitest';
import { parseDanmakuXml, danmakuToSrt, bvidFromUrl, downloadDanmaku } from './danmaku';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';

const SAMPLE_XML =
  '<i><chatserver>chat</chatserver><d p="1.5,1,25,16777215,1700000000,0,0,0">第一条弹幕</d>' +
  '<d p="12.34,1,25,16777215,1700000000,0,0,0">第二条&amp;带转义&lt;测试</d></i>';

describe('parseDanmakuXml', () => {
  it('解析时间与文本并解码实体', () => {
    const items = parseDanmakuXml(SAMPLE_XML);
    expect(items.length).toBe(2);
    expect(items[0].timeSec).toBeCloseTo(1.5);
    expect(items[0].text).toBe('第一条弹幕');
    expect(items[1].text).toBe('第二条&带转义<测试');
  });
  it('空输入返回空数组', () => {
    expect(parseDanmakuXml('').length).toBe(0);
  });
});

describe('danmakuToSrt', () => {
  it('按时间排序并生成 SRT 结构', () => {
    const srt = danmakuToSrt([
      { timeSec: 12.34, text: 'b' },
      { timeSec: 1.5, text: 'a' }
    ]);
    expect(srt).toContain('00:00:01,500 --> 00:00:05,500');
    expect(srt).toContain('00:00:12,340 --> 00:00:16,340');
    expect(srt.indexOf('a')).toBeGreaterThan(-1);
    expect(srt.indexOf('a')).toBeLessThan(srt.indexOf('b'));
  });
});

describe('bvidFromUrl', () => {
  it('提取 BV 号', () => {
    expect(bvidFromUrl('https://www.bilibili.com/video/BV1GJ411x7h7/?x=1')).toBe('BV1GJ411x7h7');
    expect(bvidFromUrl('https://example.com/x')).toBeNull();
  });
});

describe('downloadDanmaku（真实网络）', () => {
  it('BV1GJ411x7h7 弹幕下载并生成 SRT', async () => {
    const out = path.join(os.tmpdir(), 'videobox-danmaku-test', 'BV1GJ411x7h7');
    const r = await downloadDanmaku('BV1GJ411x7h7', out);
    expect(fs.existsSync(r.srtPath)).toBe(true);
    expect(r.count).toBeGreaterThan(0);
    const content = fs.readFileSync(r.srtPath, 'utf-8');
    expect(content).toContain('-->');
  }, 30000);
});
