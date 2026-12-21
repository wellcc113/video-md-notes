@echo off
setlocal
set PYTHONUTF8=1

if not exist "%~dp0vmd_native_host.py" (
    echo 找不到 "%~dp0vmd_native_host.py" 1>&2
    exit /b 1
)

for /f "delims=" %%P in ('where py 2^>nul ^| findstr /i /v /c:"\Microsoft\WindowsApps\"') do (
    "%%P" -3 -c "import sys; sys.exit(0 if sys.version_info.major == 3 else 1)" >nul 2>nul
    if not errorlevel 1 (
        "%%P" -3 -u "%~dp0vmd_native_host.py" %*
        exit /b
    )
)

for /f "delims=" %%P in ('where python 2^>nul ^| findstr /i /v /c:"\Microsoft\WindowsApps\"') do (
    "%%P" -c "import sys; sys.exit(0 if sys.version_info.major == 3 else 1)" >nul 2>nul
    if not errorlevel 1 (
        "%%P" -u "%~dp0vmd_native_host.py" %*
        exit /b
    )
)

for /f "delims=" %%P in ('where python3 2^>nul ^| findstr /i /v /c:"\Microsoft\WindowsApps\"') do (
    "%%P" -c "import sys; sys.exit(0 if sys.version_info.major == 3 else 1)" >nul 2>nul
    if not errorlevel 1 (
        "%%P" -u "%~dp0vmd_native_host.py" %*
        exit /b
    )
)

echo 找不到可用的 Python 3，請安裝 Python 3 並確認已加入 PATH。 1>&2
exit /b 1