@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
    echo Instala Node.js 22 o 24 para abrir el juego.
    pause
    exit /b 1
)
node abrir-juego.cjs
if errorlevel 1 pause
