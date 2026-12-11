#!/bin/sh
# GrainForge : lance le serveur local et ouvre le navigateur (Linux / macOS)
cd "$(dirname "$0")" || exit 1
if command -v python3 >/dev/null 2>&1; then PY=python3; else PY=python; fi
exec "$PY" serveur.py "$@"
