/**
 * 系统托盘图标加载：
 * - 按主屏 DPI 选择预烘焙的物理像素尺寸，避免 Windows 高分屏托盘图标被模糊放大
 * - 开发态读取 build/tray，打包态优先读取 extraResources/tray
 */
import { app, nativeImage, screen, type NativeImage } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

export const TRAY_ICON_SIZES = [16, 20, 24, 28, 32, 36, 40, 48, 64] as const;

export function pickTrayPixelSize(scaleFactor: number): number {
  const safeScale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  const desired = Math.max(16, Math.round(16 * safeScale));
  let best: number = TRAY_ICON_SIZES[0];
  let bestDiff = Math.abs(best - desired);
  for (const size of TRAY_ICON_SIZES) {
    const diff = Math.abs(size - desired);
    if (diff < bestDiff) {
      best = size;
      bestDiff = diff;
    }
  }
  return best;
}

function tryLoadImage(filePath: string): NativeImage | null {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const img = nativeImage.createFromBuffer(fs.readFileSync(filePath));
    return img.isEmpty() ? null : img;
  } catch {
    return null;
  }
}

export function loadTrayIcon(): NativeImage {
  let px = 16;
  try {
    px = pickTrayPixelSize(screen.getPrimaryDisplay().scaleFactor || 1);
  } catch {
    // 显示器尚未就绪时退回 16px
  }

  const fileName = `tray-${px}.png`;
  const trayDirs = [
    path.join(process.resourcesPath || '', 'tray'),
    path.join(app.getAppPath(), 'build', 'tray'),
    path.join(__dirname, '..', '..', '..', 'build', 'tray')
  ];
  for (const dir of trayDirs) {
    const img = tryLoadImage(path.join(dir, fileName));
    if (img) return img;
  }

  // 次级兜底：同目录下最接近尺寸的托盘图
  for (const dir of trayDirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      const candidates = fs
        .readdirSync(dir)
        .map((name) => /^tray-(\d+)\.png$/i.exec(name))
        .filter((m): m is RegExpExecArray => Boolean(m))
        .map((m) => Number(m[1]))
        .sort((a, b) => Math.abs(a - px) - Math.abs(b - px));
      for (const size of candidates) {
        const img = tryLoadImage(path.join(dir, `tray-${size}.png`));
        if (img) return img;
      }
    } catch {
      // ignore
    }
  }

  // 最终兜底：使用应用主图标缩放
  const iconCandidates = [
    path.join(process.resourcesPath || '', 'build', 'icon.png'),
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(__dirname, '..', '..', '..', 'build', 'icon.png')
  ];
  for (const p of iconCandidates) {
    const raw = tryLoadImage(p);
    if (raw) return raw.resize({ width: px, height: px });
  }
  return nativeImage.createEmpty();
}