#!/usr/bin/env bash
# 部署本地抖音解析服务（Evil0ctal/Douyin_TikTok_Download_API，Apache-2.0）。
# 克隆 → 独立 venv → uvicorn 起在 127.0.0.1:8721（不走 Docker，《实施规范》§7）。
set -euo pipefail
cd "$(dirname "$0")/.."

SERVICE_DIR=".parse-service/Douyin_TikTok_Download_API"
PORT="${PARSE_SERVICE_PORT:-8721}"

if [ ! -d "$SERVICE_DIR" ]; then
  echo "[parse-service] 克隆仓库..."
  git clone --depth 1 https://github.com/Evil0ctal/Douyin_TikTok_Download_API "$SERVICE_DIR"
fi

if [ ! -f ".parse-service/.venv/Scripts/python.exe" ]; then
  echo "[parse-service] 创建 venv..."
  python -m venv .parse-service/.venv
fi

PY=".parse-service/.venv/Scripts/python.exe"
"$PY" -m pip install --upgrade pip --quiet
echo "[parse-service] 安装依赖（requirements 较大，请耐心）..."
"$PY" -m pip install -r "$SERVICE_DIR/requirements.txt" --quiet

echo "[parse-service] 启动于 127.0.0.1:${PORT} ..."
cd "$SERVICE_DIR"
"../../.parse-service/.venv/Scripts/python.exe" -m uvicorn main:app --host 127.0.0.1 --port "$PORT"
