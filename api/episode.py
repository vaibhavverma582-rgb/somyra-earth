"""Fallback for a specific GDACS tropical cyclone advisory."""
import json
import re
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        args = parse_qs(urlsplit(self.path).query)
        event, episode = (args.get(k, [""])[0] for k in ("event", "episode"))
        if not all(re.fullmatch(r"[0-9]{1,12}", n) for n in (event, episode)):
            return self.send_error(400, "Invalid advisory identifier")
        url = f"https://www.gdacs.org/contentdata/resources/TC/{event}/geojson_{event}_{episode}.geojson"
        try:
            request = Request(url, headers={"User-Agent": "Somyra/1.0 (+https://github.com/vaibhavverma582-rgb/somyra-earth)"})
            with urlopen(request, timeout=16) as response:
                raw = response.read(8000001)
            if len(raw) > 8000000:
                raise ValueError("Oversized advisory")
            data = json.loads(raw)
            meta = data["metadata"]
            if str(meta["eventid"]) != event or str(meta["episodeid"]) != episode:
                raise ValueError("Wrong advisory")
            # Only these features are used by the browser's episode parser.
            data["features"] = [f for f in data["features"] if
                                (f.get("geometry") or {}).get("type") == "Point" or
                                (f.get("properties") or {}).get("Class") == "Poly_Cones"]
            body = json.dumps(data, separators=(",", ":"), allow_nan=False).encode()
        except (OSError, ValueError, TypeError, AttributeError, KeyError):
            return self.send_error(502, "Advisory unavailable")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        self.send_header("Vercel-CDN-Cache-Control", "max-age=120")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
