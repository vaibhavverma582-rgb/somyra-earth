"""Compact official RSS feed for the cyclone tracker."""
from http.server import BaseHTTPRequestHandler
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET

SOURCE = "https://www.gdacs.org/xml/rss.xml"
TYPE = "{http://www.gdacs.org}eventtype"


def cyclone_feed(raw):
    if len(raw) > 4000000 or b"<!DOCTYPE" in raw.upper():
        raise ValueError("Unexpected RSS payload")
    root = ET.fromstring(raw)
    items = root.findall("./channel/item")
    if root.tag != "rss" or not any(item.findtext(TYPE) for item in items):
        raise ValueError("Missing GDACS event data")
    rss = ET.Element("rss", {"version": "2.0", "data-cyclone-only": "true"})
    channel = ET.SubElement(rss, "channel")
    for item in items:
        if item.findtext(TYPE, "").strip() == "TC":
            channel.append(item)
    return ET.tostring(rss, encoding="utf-8")


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        request = Request(SOURCE, headers={"User-Agent": "Somyra/1.0 (+https://github.com/vaibhavverma582-rgb/somyra-earth)"})
        try:
            with urlopen(request, timeout=15) as response:
                body = cyclone_feed(response.read(4000001))
        except (OSError, ValueError, ET.ParseError):
            self.send_error(502, "GDACS feed unavailable")
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/xml; charset=utf-8")
        self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        self.send_header("Vercel-CDN-Cache-Control", "max-age=60")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
