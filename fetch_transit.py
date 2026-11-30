"""Download MBTA rail lines (subway, light rail, commuter rail) from MassGIS.

Writes viz/data/mbta_lines.geojson; each feature's `line` is RED, ORANGE, BLUE, GREEN or CR.
Silver Line (bus) and seasonal commuter rail (CapeFLYER, Foxboro) are left out.
Stdlib only: `python3 viz/fetch_transit.py`.
"""

import json
import pathlib
import urllib.parse
import urllib.request

AGOL = "https://arcgisserver.digital.mass.gov/arcgisserver/rest/services/AGOL"
OUT = pathlib.Path(__file__).parent / "data" / "mbta_lines.geojson"


def query(url, where, field):
    params = {
        "where": where,
        "outFields": field,
        "outSR": 4326,
        "maxAllowableOffset": 0.0001,  # ~10 m; plenty at regional zoom
        "geometryPrecision": 5,
        "f": "geojson",
    }
    with urllib.request.urlopen(f"{url}/query?" + urllib.parse.urlencode(params), timeout=120) as r:
        return json.load(r)["features"]


def main():
    # Layer 6 is the regional-scale (1:150k-2M) version of the rapid transit lines.
    rt = query(f"{AGOL}/MBTA_Rapid_Transit/MapServer/6", "LINE <> 'SILVER'", "LINE")
    cr = query(f"{AGOL}/MBTA_Commuter_Rail/MapServer/3", "COMMRAIL = 'Y'", "COMMRAIL")
    feats = [{"type": "Feature", "properties": {"line": f["properties"]["LINE"]}, "geometry": f["geometry"]} for f in rt]
    feats += [{"type": "Feature", "properties": {"line": "CR"}, "geometry": f["geometry"]} for f in cr]
    assert {f["properties"]["line"] for f in feats} == {"RED", "ORANGE", "BLUE", "GREEN", "CR"}
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))
    print(f"{len(rt)} rapid transit + {len(cr)} commuter rail -> {OUT} ({OUT.stat().st_size // 1024} KiB)")


if __name__ == "__main__":
    main()
