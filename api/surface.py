"""Relay the public WPC analysis without forwarding browser headers or cookies."""
from http.server import BaseHTTPRequestHandler
from urllib.request import Request, urlopen

SOURCE = "https://www.wpc.ncep.noaa.gov/discussions/codsus_hr"


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        request = Request(SOURCE, headers={"User-Agent": "Somyra/1.0 (+https://github.com/vaibhavverma582-rgb/somyra-earth)"})
        try:
            with urlopen(request, timeout=12) as response:
                body = response.read(512001)
            if len(body) > 512000 or b"CODED SURFACE FRONTAL POSITIONS" not in body or b"VALID" not in body:
                raise ValueError("Invalid analysis")
        except (OSError, ValueError):
            self.send_error(502, "WPC analysis unavailable")
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        self.send_header("Vercel-CDN-Cache-Control", "max-age=60")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
