@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 頒布レジ（PC 版） ビルド

echo.
echo   頒布レジ（PC 版） ビルド
echo   ---------------------------------------------
echo.

where node >nul 2>&1
if errorlevel 1 goto :missing
where cargo >nul 2>&1
if errorlevel 1 goto :missing

if not exist "node_modules" (
  echo   必要な部品を取得します
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :npmfail
)

echo   ビルド中。初回は 5 分から 10 分ほどかかります。
echo.
rem アプリ本体（exe）だけを作る。インストーラは作らない
call npm run build
if errorlevel 1 goto :buildfail

rem できたアプリ本体を、このフォルダの一番上に Hanpu.exe として置く
if not exist "target\release\hanpu.exe" goto :buildfail
copy /y "target\release\hanpu.exe" "Hanpu.exe" >nul
if errorlevel 1 goto :busy

echo.
echo   完了しました。このフォルダの Hanpu.exe をダブルクリックで起動します。
echo.
explorer /select,"%~dp0Hanpu.exe"
pause
exit /b 0

:busy
echo.
echo   Hanpu.exe を上書きできませんでした。頒布レジを閉じてから、もう一度実行してください。
pause
exit /b 1

:buildfail
echo.
echo   ビルドに失敗しました。上に出ているエラーを確認してください。
echo   link.exe が見つからないというエラーなら、Visual Studio Build Tools の「C++ によるデスクトップ開発」が必要です。
pause
exit /b 1

:missing
echo   Node.js（https://nodejs.org）と Rust（https://rustup.rs）が必要です。
pause
exit /b 1

:npmfail
echo   部品の取得に失敗しました。ネットワークを確認してください。
pause
exit /b 1
