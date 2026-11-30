"""Download HUD/DOT Location Affordability Index v3 for Boston-area tracts.

Boston area = the Massachusetts part of the Boston-Cambridge-Newton CBSA (14460):
Essex, Middlesex, Norfolk, Plymouth and Suffolk counties.
Writes viz/data/boston_lai_tracts.geojson. Stdlib only: `python3 viz/fetch_lai.py`.
Per tract, `p` holds one row per LAI household profile (hh1..hh8):
  [income, h_month, autos, vmt, transit_trips, auto_cost, vmt_cost, transit_cost, income_bin]
`mhi` is the tract's ACS median household income (null where ACS suppresses it).
`town` is the city/town (2010 county subdivision) holding the tract's internal point, from TIGERweb.
`rent` is the tract's renter share (0-1) and `hr` each profile's modeled renter housing cost, $/month;
the 2026-dollar conversion uses them to inflate renter and owner housing separately.
"""

import json
import pathlib
import urllib.parse
import urllib.request

LAYER = "https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Location_Affordability_Index_v3/FeatureServer/0/query"
COLS = [
    "control_hh_income",
    "model_h_cost",
    "model_autos_per_hh",
    "model_vmt_per_hh",
    "transit_trips",
    "auto_own_cost",
    "vmt_cost",
    "transit_cost",
    "income_bin",
]
FIELDS = (
    ["GEOID", "COUNTY", "median_hh_income", "pct_renters"]
    + [f"hh{n}_{c}" for n in range(1, 9) for c in COLS]
    + [f"hh{n}_t_cost" for n in range(1, 9)]
    + [f"hh{n}_model_h_cost_{t}" for n in range(1, 9) for t in ("owners", "renters")]
)
OUT = pathlib.Path(__file__).parent / "data" / "boston_lai_tracts.geojson"
TIGER = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2010/MapServer"
COUNTIES = "('009','017','021','023','025')"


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
    # POST: the field list is too long for a GET URL.
    with urllib.request.urlopen(
        LAYER, data=urllib.parse.urlencode(params).encode(), timeout=120
    ) as r:
        return json.load(r)


def tiger(layer, fields, geometry):
    params = {
        "where": f"STATE='25' AND COUNTY IN {COUNTIES}",
        "outFields": fields,
        "returnGeometry": str(geometry).lower(),
        "outSR": 4326,
        "f": "geojson",
    }
    with urllib.request.urlopen(
        f"{TIGER}/{layer}/query?" + urllib.parse.urlencode(params), timeout=120
    ) as r:
        return json.load(r)["features"]


def inside(x, y, geom):
    # Even-odd ray cast over every ring, so holes and multipolygons just work.
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    hit = False
    for ring in (r for p in polys for r in p):
        for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
            if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
                hit = not hit
    return hit


def towns():
    subs = tiger(28, "BASENAME", True)
    out = {}
    for t in tiger(14, "GEOID,INTPTLAT,INTPTLON", False):
        a = t["properties"]
        x, y = float(a["INTPTLON"]), float(a["INTPTLAT"])
        # "Braintree Town" etc. are city-form towns' legal names; people say "Braintree".
        out[a["GEOID"]] = next(
            (s["properties"]["BASENAME"].removesuffix(" Town") for s in subs if inside(x, y, s["geometry"])), None
        )
    return out


def main():
    feats, offset = [], 0
    while True:
        page = query(offset)["features"]
        feats += page
        if len(page) < 1000:
            break
        offset += 1000

    town = towns()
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
        r = a["pct_renters"] / 100
        hr = [a[f"hh{n}_model_h_cost_renters"] for n in range(1, 9)]
        # Combined H is exactly the renter-share-weighted mean of renter and owner H; the 2026 conversion relies on it.
        for n in range(1, 9):
            h = r * hr[n - 1] + (1 - r) * a[f"hh{n}_model_h_cost_owners"]
            assert abs(h - a[f"hh{n}_model_h_cost"]) < 1, (a["GEOID"], n)
        out.append(
            {
                "type": "Feature",
                "geometry": f["geometry"],
                "properties": {
                    "geoid": a["GEOID"],
                    "county": a["COUNTY"],
                    "town": town.get(a["GEOID"]),
                    "mhi": a["median_hh_income"],
                    "rent": round(r, 4),
                    "hr": [round(v, 4) for v in hr],
                    "p": rows,
                },
            }
        )

    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(
        json.dumps(
            {"type": "FeatureCollection", "features": out}, separators=(",", ":")
        )
    )
    print(
        f"{len(out)} of {len(feats)} tracts -> {OUT} ({OUT.stat().st_size // 1024} KiB)"
    )


if __name__ == "__main__":
    main()
