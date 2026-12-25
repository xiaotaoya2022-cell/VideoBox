/**
 * 素材类型判定（唯一事实源）：以磁盘真实扩展名为第一依据，fileType 仅在无扩展名时兜底。
 * 避免直链下载的 .zip/.7z 等文件因任务默认 fileType='video' 被误判成视频。
 */
export type AssetMediaKind = 'video' | 'audio' | 'image' | 'text' | 'subtitle' | 'other';

const VIDEO_EXTS = ['mp4', 'mkv', 'mov', 'webm', 'flv', 'ts', 'm4v', 'avi', 'wmv', '3gp'];
const AUDIO_EXTS = ['mp3', 'm4a', 'wav', 'flac', 'aac', 'ogg', 'opus', 'wma'];
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'heic', 'svg'];
const SUBTITLE_EXTS = ['srt', 'ass', 'vtt', 'lrc'];
const TEXT_EXTS = ['md', 'txt', 'json', 'csv', 'log', 'html', 'htm', 'xml'];

export function normalizeExt(extOrPath: string): string {
  const raw = (extOrPath || '').trim().toLowerCase();
  if (!raw) return '';
  const lastDot = raw.lastIndexOf('.');
  if (lastDot >= 0 && !raw.slice(lastDot).includes('/') && !raw.slice(lastDot).includes('\\')) {
    return raw.slice(lastDot + 1);
  }
  return raw;
}

export function classifyAssetMediaKind(fileType: string, ext: string): AssetMediaKind {
  const e = normalizeExt(ext);
  if (e) {
    if (VIDEO_EXTS.includes(e)) return 'video';
    if (AUDIO_EXTS.includes(e)) return 'audio';
    if (IMAGE_EXTS.includes(e)) return 'image';
    if (SUBTITLE_EXTS.includes(e)) return 'subtitle';
    if (TEXT_EXTS.includes(e)) return 'text';
    return 'other';
  }
  const ft = (fileType || '').toLowerCase();
  if (ft === 'video') return 'video';
  if (ft === 'audio') return 'audio';
  if (ft === 'image' || ft === 'cover') return 'image';
  if (ft === 'text') return 'text';
  if (ft === 'subtitle') return 'subtitle';
  return 'other';
}