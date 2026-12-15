"""Fixed public FDSN services. One catalogue per request so outages are isolated."""
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler
from http.client import HTTPException
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen


HOSTS = {
    "emsc": "www.seismicportal.eu",
    "shake": "quakelink.raspberryshake.org",
    "ovpf": "ws.ipgp.fr",
    "geonet": "service.geonet.org.nz",
    "gsn": "service.earthscope.org",
    "am": "data.raspberryshake.org",
}


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        query = parse_qs(urlsplit(self.path).query)
        source = query.get("source", [""])[0]
        days = query.get("days", ["1"])[0]
        minimum = query.get("min", ["4.5"])[0]
        if source not in HOSTS or days not in ("1", "7", "30") or minimum not in ("2.5", "4.5"):
            return self.send_error(400)
        now = datetime.now(timezone.utc).replace(microsecond=0, tzinfo=None)
        stations = source in ("gsn", "am")
        if stations:
            service = "station"
            params = dict(network="AM" if source == "am" else "IU,II,IC,CU",
                          level="station", endafter=now.date().isoformat())
        else:
            service = "event"
            params = dict(starttime=(now-timedelta(days=int(days))).isoformat(),
                          endtime=now.isoformat(), minmagnitude=minimum)
            if source == "emsc":
                params["limit"] = 20000
            if source == "ovpf":
                params.update(minlatitude=-22, maxlatitude=-20, minlongitude=54, maxlongitude=57)
        url = f"https://{HOSTS[source]}/fdsnws/{service}/1/query?format=text&{urlencode(params)}"
        candidates = [(url, 15)]
        if source == "am":
            # EarthScope indexes a subset of AM stations. Never substitute events.
            candidates.append((url.replace(HOSTS["am"], HOSTS["gsn"]), 7))
        for address, timeout in candidates:
            req = Request(address, headers={"User-Agent": "Somyra/1.0 (+https://somyra-earth.vercel.app/)"})
            try:
                with urlopen(req, timeout=timeout) as response:
                    body = response.read(4000001)
                    if response.status != 204 and not body.lstrip().startswith(b"#Network" if stations else b"#EventID"):
                        continue
                if len(body) > 4000000 or (stations and len(body.strip().splitlines()) < 2):
                    continue
                break
            except (OSError, ValueError, HTTPException):
                continue
        else:
            return self.send_error(502, "Seismic source unavailable")
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        ttl = 3600 if stations else 45
        if address != url:
            self.send_header("X-Station-Coverage", "earthscope-subset")
            ttl = 180
        self.send_header("Cache-Control", f"public, max-age=0, s-maxage={ttl}")
        self.send_header("X-Checked-UTC", now.isoformat()+"Z")
        self.end_headers()
        self.wfile.write(body)
