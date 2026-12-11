#!/usr/bin/env python3
"""GrainForge : sert l'application en local et ouvre le navigateur. Python 3 seul suffit.
Usage : python3 serveur.py [port]   (défaut 8000)"""
import http.server, socketserver, os, sys, webbrowser, threading
os.chdir(os.path.dirname(os.path.abspath(__file__)))
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript', '.mjs': 'text/javascript'}
    def log_message(self, *a): pass
for p in range(port, port + 20):
    try:
        srv = socketserver.TCPServer(('127.0.0.1', p), H); break
    except OSError: continue
else: sys.exit('Aucun port libre')
url = f'http://127.0.0.1:{p}/index.html'
print(f'GrainForge : {url}\n(Ctrl+C pour arrêter)')
threading.Timer(0.6, lambda: webbrowser.open(url)).start()
try: srv.serve_forever()
except KeyboardInterrupt: pass
