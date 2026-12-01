#!/usr/bin/env bash
# 安装 yt-dlp 到项目专属 venv（.venv-ytdlp），《实施规范》§10。
set -euo pipefail
cd "$(dirname "$0")/.."

VENV_PY=".venv-ytdlp/Scripts/python.exe"

if [ ! -f "$VENV_PY" ]; then
  echo "[setup-ytdlp] 创建 venv..."
  python -m venv .venv-ytdlp
fi

"$VENV_PY" -m pip install --upgrade pip --quiet
echo "[setup-ytdlp] 安装 yt-dlp..."
"$VENV_PY" -m pip install -U yt-dlp --quiet

"$VENV_PY" -c "import yt_dlp; print('[setup-ytdlp] yt-dlp', yt_dlp.version.__version__, 'OK')"
