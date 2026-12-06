@echo off
rem VELVET BLUE - one-click start for Windows. Double-click this file.
rem First run: creates a virtual environment, installs dependencies, prepares .env and the database.
cd /d "%~dp0"
title VELVET BLUE

where py >nul 2>nul && (set "PY=py -3") || (set "PY=python")
%PY% --version >nul 2>nul || (
  echo Python 3.10+ was not found. Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
  pause & exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Creating virtual environment...
  %PY% -m venv .venv || (echo Could not create the virtual environment. & pause & exit /b 1)
)
call ".venv\Scripts\activate.bat"

if not exist ".venv\installed.flag" (
  echo Installing dependencies ^(first run only^)...
  python -m pip install --upgrade pip >nul
  python -m pip install -r requirements.txt || (echo Dependency installation failed. & pause & exit /b 1)
  echo done> ".venv\installed.flag"
)

python scripts\setup_env.py
python manage.py migrate --noinput || (pause & exit /b 1)

echo.
echo  VELVET BLUE is starting at http://127.0.0.1:8000  (press Ctrl+C in this window to stop)
echo.
start "" "http://127.0.0.1:8000"
python manage.py runserver 127.0.0.1:8000 --noreload
pause
