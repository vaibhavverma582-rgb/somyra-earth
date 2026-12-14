"""Resolve a rounded device position using the public Photon service."""
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen
import json
import re


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        params = parse_qs(urlsplit(self.path).query)
        lat, lon = (params.get(key, [""])[0] for key in ("lat", "lon"))
        for value, limit in ((lat, 90), (lon, 180)):
            if not re.fullmatch(r"-?[0-9]{1,3}\.[0-9]{3}", value) or abs(float(value)) > limit:
                self.send_error(400, "Invalid location")
                return
        request = Request(
            f"https://photon.komoot.io/reverse?lat={lat}&lon={lon}&radius=0.5&limit=1&lang=en",
            headers={"User-Agent": "Somyra/1.0 (+https://github.com/vaibhavverma582-rgb/somyra-earth)"},
        )
        try:
            with urlopen(request, timeout=6) as response:
                body = response.read(65536)
            if not isinstance(json.loads(body)["features"], list):
                raise ValueError
        except (OSError, ValueError, TypeError, KeyError):
            self.send_error(502, "Locality unavailable")
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "private, no-store")
        self.end_headers()
        self.wfile.write(body)
