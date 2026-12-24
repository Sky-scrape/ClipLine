@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "VCVARS=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if exist "%VCVARS%" call "%VCVARS%"
where cl >nul 2>&1 || (echo 未找到 MSVC 编译器 cl.exe，请检查 Visual Studio Build Tools 安装路径。 & pause & exit /b 1)

echo 正在启动 ClipLine 测试开发版 [com.clipline.desktop.dev / 默认快捷键 Ctrl+Alt+Space]...
call npm run tauri:dev
if errorlevel 1 pause
