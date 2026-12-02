"""Local test server for Travel Fund Tracker (no caching, so changes show on refresh).
Run:  python3 serve.py   then open http://localhost:3012"""
import http.server, socketserver

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

socketserver.ThreadingTCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(('', 3012), NoCache) as s:
    print('Travel Fund Tracker running at http://localhost:3012')
    s.serve_forever()
