#!/bin/bash
# MyGames 大厅一键启动：后端 :7080 + 前端 :5178（Ctrl+C 一并退出）
set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)"
echo "Starting MyGames Lobby..."
echo "  Backend : http://localhost:7080"
echo "  Lobby   : http://localhost:5178"
trap 'kill 0' EXIT
(cd "$DIR/Lobby/backend" && cargo run -p gateway) &
(cd "$DIR/Lobby/frontend" && npm run dev) &
wait
