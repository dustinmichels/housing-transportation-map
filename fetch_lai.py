"""Download HUD/DOT Location Affordability Index v3 for Boston-area tracts.

Boston area = the Massachusetts part of the Boston-Cambridge-Newton CBSA (14460):
Essex, Middlesex, Norfolk, Plymouth and Suffolk counties.
Writes viz/data/boston_lai_tracts.geojson. Stdlib only: `python3 viz/fetch_lai.py`.
Per tract, `p` holds one row per LAI household profile (hh1..hh8):
  [income, h_month, autos, vmt, transit_trips, auto_cost, vmt_cost, transit_cost, income_bin]
"""

import json
import pathlib
import urllib.parse
import urllib.request

LAYER = "https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Location_Affordability_Index_v3/FeatureServer/0/query"
COLS = ["control_hh_income", "model_h_cost", "model_autos_per_hh", "model_vmt_per_hh",
        "transit_trips", "auto_own_cost", "vmt_cost", "transit_cost", "income_bin"]
FIELDS = ["GEOID", "COUNTY"] + [f"hh{n}_{c}" for n in range(1, 9) for c in COLS] + \
         [f"hh{n}_t_cost" for n in range(1, 9)]
OUT = pathlib.Path(__file__).parent / "data" / "boston_lai_tracts.geojson"


def query(offset):
    params = {
        "where": "GEOID LIKE '25%' AND area_stfid = 14460",
        "outFields": ",".join(FIELDS),
        "outSR": 4326,
        "geometryPrecision": 5,
        "maxAllowableOffset": 0.0002,  # ~20 m simplification keeps the file small
        "resultOffset": offset,
        "resultRecordCount": 1000,
        "orderByFields": "GEOID",
        "f": "geojson",
    }
    with urllib.request.urlopen(LAYER + "?" + urllib.parse.urlencode(params), timeout=120) as r:
        return json.load(r)


def main():
    feats, offset = [], 0
    while True:
        page = query(offset)["features"]
        feats += page
        if len(page) < 1000:
            break
        offset += 1000

    out = []
    for f in feats:
        a = f["properties"]
        rows = []
        for n in range(1, 9):
            row = [a[f"hh{n}_{c}"] for c in COLS]
            if None in row:
                break
            # The model's output end: T is exactly the sum of its three cost parts.
            assert abs(sum(row[5:8]) - a[f"hh{n}_t_cost"]) < 1, (a["GEOID"], n)
            rows.append([round(v, 4) if isinstance(v, float) else v for v in row])
        if len(rows) < 8 or not f.get("geometry"):
            continue  # unpopulated tracts (water, parks) have no estimates
        out.append({"type": "Feature", "geometry": f["geometry"],
                    "properties": {"geoid": a["GEOID"], "county": a["COUNTY"], "p": rows}})

    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps({"type": "FeatureCollection", "features": out}, separators=(",", ":")))
    print(f"{len(out)} of {len(feats)} tracts -> {OUT} ({OUT.stat().st_size // 1024} KiB)")


if __name__ == "__main__":
    main()
