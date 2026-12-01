#!/usr/bin/env bash
# 下载外部工具（外部进程调用，不链接不分发修改版——《总设计书》§7 License 策略）：
#  - aria2 1.37.0 win64（GPL-2.0，仅外部进程调用）→ vendor/aria2/aria2c.exe
#  - 复制系统 ffmpeg/ffprobe（若存在）→ vendor/ffmpeg/（打包时随 extraResources 带上）
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p vendor/aria2 vendor/ffmpeg

if [ ! -f vendor/aria2/aria2c.exe ]; then
  echo "[external-tools] 下载 aria2..."
  URL="https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip"
  TMP=$(mktemp -d)
  curl -L -o "$TMP/aria2.zip" "$URL" --retry 3 -sS
  cd "$TMP"
  # 只解出 aria2c.exe 到 vendor 目录（避免其它成分入库）
  unzip -o aria2.zip -d extracted >/dev/null
  find extracted -name aria2c.exe -exec cp {} "F:/VideoBox/vendor/aria2/aria2c.exe" \;
  test -f "F:/VideoBox/vendor/aria2/aria2c.exe" || { echo "aria2c.exe 提取失败"; exit 1; }
  cd - >/dev/null
  rm -rf "$TMP"
fi
"F:/VideoBox/vendor/aria2/aria2c.exe" --version | head -1

if [ ! -f vendor/ffmpeg/ffmpeg.exe ]; then
  FF=$(command -v ffmpeg || true)
  FP=$(command -v ffprobe || true)
  if [ -n "$FF" ] && [ -n "$FP" ]; then
    echo "[external-tools] 复制 ffmpeg/ffprobe 到 vendor/ffmpeg ..."
    cp "$FF" vendor/ffmpeg/ffmpeg.exe
    cp "$FP" vendor/ffmpeg/ffprobe.exe
  else
    echo "[external-tools] 系统未找到 ffmpeg/ffprobe，跳过复制（打包前需手动放置 vendor/ffmpeg）"
  fi
fi
ls -la vendor/ffmpeg/ 2>/dev/null || true
echo "[external-tools] done"
