#!/usr/bin/env bash
# 原生依赖安装器（无 MSVC 工具链环境的替代路径）：
#  1. 确保 electron 二进制已下载（npm --ignore-scripts 会跳过 electron 的 postinstall）
#  2. 确保 better-sqlite3 使用 Electron ABI 的官方预编译二进制（v11.10.0 提供 electron-v130 win32-x64）
# 用法：npm install --ignore-scripts && npm run install-native
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f node_modules/electron/dist/electron.exe ]; then
  echo "[setup-native] 下载 electron 二进制..."
  node node_modules/electron/install.js
fi

if [ ! -f node_modules/better-sqlite3/build/Release/better_sqlite3.node ]; then
  VER=$(node -p "require('./node_modules/electron/package.json').version")
  echo "[setup-native] 拉取 better-sqlite3 预编译(electron ${VER})..."
  (cd node_modules/better-sqlite3 && node ../prebuild-install/bin.js -r electron -t "${VER}" --verbose)
fi

echo "[setup-native] done"
