#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
echo "===== Discord 单 Bot 版 一键启动 ====="
if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js，请先安装 https://nodejs.org"; exit 1
fi
if [ ! -f .env ]; then
  cp .env.example .env
  echo "已生成 .env，请填写 DISCORD_TOKEN / CLIENT_ID / GUILD_ID 后重新运行。"; exit 1
fi
if [ ! -f config/roles.json ]; then
  cp config/roles.example.json config/roles.json
  echo "已生成 config/roles.json，请填写身份组 ID 后重新运行。"; exit 1
fi
if [ ! -d node_modules ]; then
  echo "正在安装依赖（首次运行）..."; npm install
fi
echo "启动 Bot..."
node src/index.js
