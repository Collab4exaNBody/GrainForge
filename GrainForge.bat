@echo off
rem GrainForge : lance le serveur local et ouvre le navigateur (Windows)
cd /d "%~dp0"
where py >nul 2>nul && (py -3 serveur.py %*) || (python serveur.py %*)
pause
