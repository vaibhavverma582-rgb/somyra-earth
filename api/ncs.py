"""Read the NCS recent-event table for both the local preview and Vercel."""
import html
import json
import math
import re
import ssl
from datetime import datetime
from http.server import BaseHTTPRequestHandler
from urllib.request import urlopen

URL = "https://seismo.gov.in/MIS/riseq/earthquake"


def parse_events(page):
    events = {}
    for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", page, re.I | re.S):
        cells = [html.unescape(re.sub(r"<[^>]*>", "", col)).strip()
                 for col in re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.I | re.S)]
        if len(cells) < 8:
            continue
        # The next cell after location describes a nearby city, often across a border.
        magnitude, origin, latitude, longitude, depth, place, _, status = cells[:8]
        try:
            time = int(datetime.strptime(origin + "+0530", "%Y-%m-%d %H:%M:%S%z").timestamp()) * 1000
            lat, lon, mag = float(latitude), float(longitude), float(magnitude)
            if not (-90 <= lat <= 90 and -180 <= lon <= 180 and math.isfinite(mag)):
                continue
        except ValueError:
            continue
        key = f"ncs-{time}-{lat}-{lon}"
        events[key] = dict(id=key, time=time, lat=lat, lon=lon, mag=mag, place=place,
                           depth=float(depth) if re.fullmatch(r"-?\d+(?:\.\d+)?", depth) else None,
                           status=status)
    if not events:
        raise ValueError("NCS table unavailable")
    return sorted(events.values(), key=lambda e: -e["time"])


def serve_ncs(server):
    context = ssl.create_default_context()
    # NCS uses an older TLS handshake. Keep certificate and hostname checks enabled.
    context.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
    try:
        with urlopen(URL, context=context, timeout=12) as response:
            page = response.read(4_000_001)
        if len(page) > 4_000_000:
            raise ValueError("Oversize response")
        body = json.dumps(parse_events(page.decode("utf-8", "replace")), allow_nan=False).encode()
    except (OSError, ValueError):
        return server.send_error(502, "NCS feed unavailable")
    server.send_response(200)
    server.send_header("Content-Type", "application/json")
    server.send_header("Cache-Control", "no-store")
    server.send_header("Content-Length", str(len(body)))
    if server.headers.get("Origin") == "null":
        server.send_header("Access-Control-Allow-Origin", "null")
    server.end_headers()
    server.wfile.write(body)


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        serve_ncs(self)
