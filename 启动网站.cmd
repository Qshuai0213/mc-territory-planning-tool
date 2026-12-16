@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动东北小巴黎规划台...
echo 打开浏览器访问: http://localhost:3210
node server.mjs
if errorlevel 1 pause
