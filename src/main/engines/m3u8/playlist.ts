/**
 * m3u8 播放列表解析（纯函数，可单测）。
 */
import { URL } from 'url';

export interface ParsedPlaylist {
  segments: string[]; // 绝对 URL
  initSegment?: string;
  totalDurationSec: number;
}

export function resolveRef(base: string, ref: string): string {
  return new URL(ref, base).toString();
}

/** 解析 media playlist；识别 EXTINF 时长、EXT-X-MAP init 段 */
export function parseMediaPlaylist(text: string, playlistUrl: string): ParsedPlaylist {
  const lines = text.split(/\r?\n/);
  const segments: string[] = [];
  let total = 0;
  let initSegment: string | undefined;
  let pendingDur = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      pendingDur = parseFloat(line.slice(8).split(',')[0]) || 0;
      continue;
    }
    if (line.startsWith('#EXT-X-MAP:')) {
      const m = line.match(/URI="([^"]+)"/);
      if (m) initSegment = resolveRef(playlistUrl, m[1]);
      continue;
    }
    if (line.startsWith('#')) continue;
    segments.push(resolveRef(playlistUrl, line));
    total += pendingDur;
    pendingDur = 0;
  }
  return { segments, initSegment, totalDurationSec: total };
}

export interface MasterVariant {
  bandwidth: number;
  uri: string;
}

/** 解析 master playlist 的变体列表（BANDWIDTH 降序） */
export function parseMasterPlaylist(text: string, playlistUrl: string): MasterVariant[] {
  const out: MasterVariant[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] || '').trim();
    if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
    const bw = Number((line.match(/BANDWIDTH=(\d+)/) || [])[1] || 0);
    const next = (lines[i + 1] || '').trim();
    if (next && !next.startsWith('#')) {
      out.push({ bandwidth: bw, uri: resolveRef(playlistUrl, next) });
    }
  }
  out.sort((a, b) => b.bandwidth - a.bandwidth);
  return out;
}

export function isMasterPlaylist(text: string): boolean {
  return text.includes('#EXT-X-STREAM-INF');
}
