#!/usr/bin/env bash
# 安装本地转写引擎 faster-whisper（独立 venv，Python 3.12）。
# 模型文件首次转写时按需下载（默认走 hf-mirror.com 镜像）。
set -euo pipefail
cd "$(dirname "$0")/.."

VENV_PY=".venv-whisper/Scripts/python.exe"

if [ ! -f "$VENV_PY" ]; then
  echo "[setup-whisper] 用 Python 3.12 创建 venv..."
  py -3.12 -m venv .venv-whisper
fi

"$VENV_PY" -m pip install --upgrade pip --quiet
echo "[setup-whisper] 安装 faster-whisper（pin: huggingface_hub<1.0、av==14.2.0，规避 av19 移除 metadata_errors 参数的不兼容）..."
HF_ENDPOINT="${HF_ENDPOINT:-https://hf-mirror.com}" "$VENV_PY" -m pip install -U "faster-whisper" "huggingface_hub<1.0" --quiet
"$VENV_PY" -m pip install --only-binary :all: "av==14.2.0" --quiet

"$VENV_PY" -c "import faster_whisper; print('[setup-whisper] faster-whisper', faster_whisper.__version__, 'OK')"
