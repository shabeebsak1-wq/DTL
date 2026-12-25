@echo off
cd /d "%~dp0"
echo Attendly running at http://localhost:8080  (close this window to stop)
start "" http://localhost:8080
python -m http.server 8080 --bind 127.0.0.1 || npx --yes http-server -p 8080 -a 127.0.0.1 -c-1
