#!/usr/bin/env bash
# 部署本地抖音解析服务（薄包装：PyPI 官方库 douyin-tiktok-scraper[Apache-2.0] + 自维护 FastAPI 包装，MIT）。
# 说明：上游 Evil0ctal 仓库 v5 起改为 uv+Docker 重型架构且历史被重写（requirements.txt/main:app
# 形态消失，旧 tag 已删），故改用其 PyPI 同源引擎库 + 本仓库内的包装服务（services/parse-service/）。
# 端口 127.0.0.1:8721（《实施规范》§7/§8）。
set -euo pipefail
cd "$(dirname "$0")/.."

SERVICE_DIR=".parse-service"
PORT="${PARSE_SERVICE_PORT:-8721}"

if [ ! -f "$SERVICE_DIR/.venv/Scripts/python.exe" ]; then
  echo "[parse-service] 用 Python 3.12 创建 venv..."
  py -3.12 -m venv "$SERVICE_DIR/.venv"
fi

PY="$SERVICE_DIR/.venv/Scripts/python.exe"
"$PY" -m pip install --upgrade pip --quiet
echo "[parse-service] 安装 douyin-tiktok-scraper + fastapi + uvicorn..."
"$PY" -m pip install --quiet douyin-tiktok-scraper fastapi "uvicorn[standard]"

echo "[parse-service] 启动于 127.0.0.1:${PORT}（Ctrl+C 停止）..."
"$PY" "services/parse-service/main.py" --port "$PORT"
