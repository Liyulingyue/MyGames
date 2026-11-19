@echo off
REM MyGames 大厅一键启动：后端 :7080 + 前端 :5178
echo Starting MyGames Lobby...
echo   Backend : http://localhost:7080
echo   Lobby   : http://localhost:5178
start "Lobby Backend (gateway :7080)" cmd /k "cd /d %~dp0..\Lobby\backend && cargo run -p gateway"
start "Lobby Frontend (vite :5178)" cmd /k "cd /d %~dp0..\Lobby\frontend && npm run dev"
echo.
echo 两个窗口已启动，浏览器打开 http://localhost:5178 即可。
echo 关闭大厅 = 直接关掉那两个窗口。
pause
