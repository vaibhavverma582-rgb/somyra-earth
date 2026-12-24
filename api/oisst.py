"""Read one NOAA OISST v2.1 anomaly grid cell from ERDDAP."""
from datetime import date
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        args = parse_qs(urlsplit(self.path).query)
        try:
            start, end = (date.fromisoformat(args[k][0]) for k in ("start", "end"))
            lat, lon = (float(args[k][0]) for k in ("lat", "lon"))
            if not (-90 <= lat <= 90 and -180 <= lon <= 180 and
                    0 <= (end - start).days <= 30 and start >= date(1981, 9, 1)):
                raise ValueError
        except (KeyError, ValueError):
            return self.send_error(400, "Invalid OISST point or dates")
        url = ("https://upwell.pfeg.noaa.gov/erddap/griddap/ncdcOisst21Agg.csv?"
               f"anom%5B({start}T12:00:00Z):1:({end}T12:00:00Z)%5D%5B0%5D"
               f"%5B({lat:.5f})%5D%5B({lon % 360:.5f})%5D")
        try:
            with urlopen(url, timeout=16) as response:
                body = response.read(16385)
            if len(body) > 16384 or not body.startswith(b"time,zlev,latitude,longitude,anom"):
                raise ValueError
        except (OSError, ValueError):
            return self.send_error(502, "NOAA OISST unavailable")
        self.send_response(200)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Cache-Control", "public, max-age=3600, s-maxage=86400")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)
