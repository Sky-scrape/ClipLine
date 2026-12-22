@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "VCVARS=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if exist "%VCVARS%" call "%VCVARS%"
where cl >nul 2>&1 || (echo 未找到 MSVC 编译器 cl.exe，请检查 Visual Studio Build Tools 安装路径。 & pause & exit /b 1)

echo 正在构建 ClipLine 发布版 [release\ClipLine.exe]...
call npm run tauri:build:portable
if errorlevel 1 (
    echo.
    echo 构建失败，请查看上方输出。
    pause
    exit /b 1
)

if not exist "release" mkdir "release"
copy /y "src-tauri\target\release\clipline.exe" "release\ClipLine.exe" >nul
if errorlevel 1 (
    echo.
    echo exe 已生成在 src-tauri\target\release\clipline.exe，但无法覆盖 release\ClipLine.exe：
    echo 它可能正在运行，请先从托盘退出发布版 ClipLine 再复制。
) else (
    echo.
    echo 已生成发布版：%~dp0release\ClipLine.exe
)
pause
