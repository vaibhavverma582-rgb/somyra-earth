"""Build the default historical month from NOAA NCEI final daily files (h5py, numpy)."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen
import calendar
import gzip
import h5py
import numpy as np
import time

month = "202512"
days = calendar.monthrange(int(month[:4]), int(month[4:]))[1]
root = Path(__file__).resolve().parents[1]
folder = root / "dist" / "oisst" / month
folder.mkdir(parents=True, exist_ok=True)
(root / ".openai").mkdir(exist_ok=True)


def daily(day):
    stamp = f"{month}{day:02d}"
    path = root / ".openai" / (stamp + ".nc")
    url = ("https://www.ncei.noaa.gov/data/sea-surface-temperature-optimum-interpolation/"
           f"v2.1/access/avhrr/{month}/oisst-avhrr-v02r01.{stamp}.nc")
    for attempt in range(4):
        try:
            if not path.exists() or attempt:
                with urlopen(url, timeout=35) as r:
                    path.write_bytes(r.read())
            with h5py.File(path) as f:
                a = f["anom"]
                assert a.shape == (1, 1, 720, 1440) and a.attrs["_FillValue"][0] == -999
                assert np.isclose(a.attrs["scale_factor"][0], .01) and a.attrs["add_offset"][0] == 0
                assert f["lat"][0] == -89.875 and f["lon"][0] == .125
                return a[0, 0]
        except OSError:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


with ThreadPoolExecutor(4) as pool:
    cube = np.stack(list(pool.map(daily, range(1, days + 1))))
print("19.875 N 72.125 E", cube[:, 439, 288])
for band in range(18):
    # Independent 10 degree latitude bands. Preserve all grid cells and missing values.
    data = cube[:, band * 40:(band + 1) * 40].astype("<i2")
    (folder / f"{band}.bin").write_bytes(gzip.compress(data.tobytes(), compresslevel=6, mtime=0))
print("Archive bytes", sum(p.stat().st_size for p in folder.glob("*.bin")))
