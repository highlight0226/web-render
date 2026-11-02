@echo off
rem ============================================================
rem  serve.bat -- start a local static server for the viewer
rem
rem  Preferred: Windows PowerShell (built into Windows, no
rem  Python / Node / Anaconda needed) -> serve.ps1
rem
rem  Usage:  double-click, or   serve.bat 8010
rem  Stop :  close this window / Ctrl+C
rem
rem  ASCII-only on purpose (cmd codepage safety).
rem ============================================================
setlocal
cd /d "%~dp0"

set "PORT=%~1"
if "%PORT%"=="" set "PORT=8000"

echo.
echo  Molecular / Crystal Web Viewer -- local server on port %PORT%
echo.

where powershell >nul 2>nul
if not errorlevel 1 (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port %PORT%
  goto :done
)

echo [warn] PowerShell not found, falling back to Python...
where py >nul 2>nul
if not errorlevel 1 (
  py -3 -m http.server %PORT% --bind 127.0.0.1
  goto :done
)
where python >nul 2>nul
if not errorlevel 1 (
  python -m http.server %PORT% --bind 127.0.0.1
  goto :done
)

echo [error] No local runtime found (PowerShell / Python).
echo         PowerShell normally ships with Windows -- check that it is available.
pause

:done
endlocal
