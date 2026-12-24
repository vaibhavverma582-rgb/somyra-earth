"""Run python serve_atlas.py to preview dist with Somyra's public map feeds."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import urlopen
import re

ROOT = Path(__file__).resolve().parent / "dist"
PUBLIC = re.compile(
    r"/(?:grids/(?:gfs25|gfs50|hycom|oisst/[0-9]{4})|api/(?:gdacs|episode|seismic|ncs)"
    r"|observations/(?:fires|metar|cyclones|surface-lows|nhc|southern-ocean|south-pacific"
    r"|south-africa|north-atlantic|west-pacific|australia-ne|australia-se|imd-products"
    r"|imd/[\w-]+\.geojson|cyclone-(?:geometry|report)/\d+/\d+"
    r"|cyclone-metadata/\d+/geojson_\d+_\d+\.geojson))"
)


class Preview(SimpleHTTPRequestHandler):
    def end_headers(self):
        if urlsplit(self.path).path in ("/world-land.png", "/earth-blue-marble.jpg"):
            self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def do_GET(self):
        route = urlsplit(self.path)
        if not PUBLIC.fullmatch(route.path):
            return super().do_GET()
        if len(route.query) > 3000:
            return self.send_error(400)
        url = "https://somyra-earth.vercel.app" + route.path
        if route.query:
            url += "?" + route.query
        try:
            with urlopen(url, timeout=30) as response:
                content = response.read(32_000_001)
                mime = response.headers.get_content_type()
        except HTTPError as error:
            return self.send_error(error.code)
        except OSError:
            return self.send_error(502)
        if len(content) > 32_000_000:
            return self.send_error(502)
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)


if __name__ == "__main__":
    print("Somyra preview at http://127.0.0.1:8767", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8767), partial(Preview, directory=str(ROOT))).serve_forever()
