#!/usr/bin/env bash
# 冒烟测试：《实施规范》§10 汇总检查（构建 + 单测 + 应用启动）。
set -uo pipefail
cd "$(dirname "$0")/.."
FAIL=0

step() { echo; echo "===== $1 ====="; }

step "1/5 npm install（--ignore-scripts）"
npm install --ignore-scripts --no-audit --no-fund || FAIL=1

step "2/5 原生依赖（electron + better-sqlite3 预编译）"
npm run install-native || FAIL=1

step "3/5 npm run build"
npm run build || FAIL=1

test -f dist/main/index.js || { echo "缺少 dist/main/index.js"; FAIL=1; }
test -f dist/preload/bridge.js || { echo "缺少 dist/preload/bridge.js"; FAIL=1; }
test -f dist/renderer/index.html || { echo "缺少 dist/renderer/index.html"; FAIL=1; }

step "4/5 npx vitest run"
npx vitest run || FAIL=1

step "5/5 应用冒烟启动（VIDEOBOX_SMOKE=1，12s 后自动退出）"
VIDEOBOX_SMOKE=1 npx electron . && echo "[smoke] 应用启动 OK" || { echo "[smoke] 应用启动失败"; FAIL=1; }

step "结果"
if [ "$FAIL" -eq 0 ]; then
  echo "SMOKE PASSED"
else
  echo "SMOKE FAILED"
fi
exit "$FAIL"
