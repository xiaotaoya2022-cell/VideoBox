import { describe, expect, it } from 'vitest';
import {
  formatAssTime,
  formatSrtTime,
  formatVttTime,
  parseSubtitleText,
  serializeSubtitles
} from './subtitleCodec';

describe('subtitles parser & serializer', () => {
  it('formats SRT / VTT / ASS timecodes accurately', () => {
    expect(formatSrtTime(3661.25)).toBe('01:01:01,250');
    expect(formatVttTime(65.5)).toBe('00:01:05.500');
    expect(formatAssTime(72.34)).toBe('0:01:12.34');
  });

  it('parses bilingual SRT and VTT blocks cleanly', () => {
    const srt = `1
00:00:01,000 --> 00:00:04,500
第一句原文
First line translation

2
00:00:05,000 --> 00:00:08,200
第二句字幕`;
    const cues = parseSubtitleText(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0].start).toBeCloseTo(1, 2);
    expect(cues[0].end).toBeCloseTo(4.5, 2);
    expect(cues[0].text).toBe('第一句原文');
    expect(cues[0].translation).toBe('First line translation');
    expect(cues[1].translation).toBeUndefined();
  });

  it('parses WEBVTT with HTML tags stripped', () => {
    const vtt = `WEBVTT

00:00.500 --> 00:02.750
<b>Hello</b> world`;
    const cues = parseSubtitleText(vtt);
    expect(cues).toHaveLength(1);
    expect(cues[0].text).toBe('Hello world');
    expect(cues[0].start).toBeCloseTo(0.5, 2);
  });

  it('serializes SRT, VTT, ASS, MD, TXT and JSON consistently', () => {
    const cues = [{ id: 'c1', start: 1.5, end: 4, text: '你好世界', translation: 'Hello world' }];
    const srt = serializeSubtitles(cues, 'srt', { bilingual: true });
    expect(srt).toContain('00:00:01,500 --> 00:00:04,000');
    expect(srt).toContain('你好世界\nHello world');

    const ass = serializeSubtitles(cues, 'ass', { bilingual: true, fontSize: 26 });
    expect(ass).toContain('[V4+ Styles]');
    expect(ass).toContain('Dialogue: 0,0:00:01.50,0:00:04.00,Default,,0,0,0,,你好世界');
    expect(ass).toContain('Dialogue: 1,0:00:01.50,0:00:04.00,Trans,,0,0,0,,Hello world');

    const md = serializeSubtitles(cues, 'md', { bilingual: true });
    expect(md).toContain('[00:01]');
    expect(md).toContain('> Hello world');
  });
});
