/**
 * 字幕编解码纯模块（零 Electron 依赖）：
 * SRT / VTT 解析，以及 SRT / VTT / ASS（双语样式）/ TXT / Markdown / JSON 序列化。
 */
import type { SubtitleCue, SubtitleStyle } from '../../shared/types';

function pad2(n: number): string {
  return String(Math.floor(Math.max(0, n))).padStart(2, '0');
}
function pad3(n: number): string {
  return String(Math.floor(Math.max(0, n))).padStart(3, '0');
}

export function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${pad2(h)}:${pad2(m)}:${pad2(rem)},${pad3(ms === 1000 ? 999 : ms)}`;
}

export function formatVttTime(sec: number): string {
  return formatSrtTime(sec).replace(',', '.');
}

export function formatAssTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = Math.floor(s % 60);
  const cs = Math.floor((s - Math.floor(s)) * 100);
  return `${h}:${pad2(m)}:${pad2(rem)}.${pad2(cs)}`;
}

function parseTimeToken(tok: string): number {
  const clean = tok.trim().replace(',', '.');
  const parts = clean.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? 0;
}

export function parseSubtitleText(raw: string): SubtitleCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;
    if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const m = lines[timeIdx].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    if (!m) continue;
    const start = parseTimeToken(m[1]);
    const end = Math.max(start + 0.2, parseTimeToken(m[2]));
    const bodyLines = lines
      .slice(timeIdx + 1)
      .map((l) => l.replace(/<[^>]+>/g, '').trim())
      .filter(Boolean);
    if (bodyLines.length === 0) continue;
    cues.push({
      id: `cue-${cues.length + 1}`,
      start,
      end,
      text: bodyLines[0],
      translation: bodyLines.length > 1 ? bodyLines.slice(1).join(' ') : undefined
    });
  }
  return cues;
}

function hexToAssBgr(hex: string): string {
  const h = hex.replace('#', '').trim();
  if (h.length !== 6) return '&H00FFFFFF';
  const r = h.slice(0, 2);
  const g = h.slice(2, 4);
  const b = h.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

export function serializeSubtitles(
  cues: SubtitleCue[],
  format: 'srt' | 'vtt' | 'ass' | 'txt' | 'md' | 'json',
  style?: Partial<SubtitleStyle>
): string {
  const bilingual = style?.bilingual !== false;
  if (format === 'json') return JSON.stringify(cues, null, 2);
  if (format === 'txt') {
    return cues
      .map((c) => (bilingual && c.translation ? `${c.text}\n${c.translation}` : c.text))
      .join('\n\n');
  }
  if (format === 'md') {
    return cues
      .map((c) => {
        const ts = `[${pad2(c.start / 60)}:${pad2(c.start % 60)}]`;
        return bilingual && c.translation
          ? `- **${ts}** ${c.text}\n  > ${c.translation}`
          : `- **${ts}** ${c.text}`;
      })
      .join('\n');
  }
  if (format === 'vtt') {
    const body = cues
      .map((c) => {
        const txt = bilingual && c.translation ? `${c.text}\n${c.translation}` : c.text;
        return `${formatVttTime(c.start)} --> ${formatVttTime(c.end)}\n${txt}`;
      })
      .join('\n\n');
    return `WEBVTT\n\n${body}\n`;
  }
  if (format === 'ass') {
    const fsSize = style?.fontSize ?? 24;
    const primary = hexToAssBgr(style?.primaryColor ?? '#FFFFFF');
    const secondary = hexToAssBgr(style?.translationColor ?? '#FDE047');
    const outline = style?.outlineWidth ?? 2;
    const marginV = style?.marginBottom ?? 28;
    const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,${fsSize},${primary},&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,${outline},1,2,24,24,${marginV},1
Style: Trans,Microsoft YaHei,${Math.max(16, fsSize - 4)},${secondary},&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,${outline},1,2,24,24,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;
    const events = cues
      .map((c) => {
        const cleanMain = c.text.replace(/\n/g, '\\N');
        const mainLine = `Dialogue: 0,${formatAssTime(c.start)},${formatAssTime(c.end)},Default,,0,0,0,,${cleanMain}`;
        if (bilingual && c.translation) {
          const cleanTr = c.translation.replace(/\n/g, '\\N');
          return `${mainLine}\nDialogue: 1,${formatAssTime(c.start)},${formatAssTime(c.end)},Trans,,0,0,0,,${cleanTr}`;
        }
        return mainLine;
      })
      .join('\n');
    return `${header}\n${events}\n`;
  }
  return (
    cues
      .map((c, idx) => {
        const txt = bilingual && c.translation ? `${c.text}\n${c.translation}` : c.text;
        return `${idx + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${txt}`;
      })
      .join('\n\n') + '\n'
  );
}
