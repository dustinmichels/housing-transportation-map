/**
 * Download HUD/DOT Location Affordability Index v3 for every Massachusetts tract.
 *
 * Writes data/lai_tracts.geojson: `bun scripts/fetch_lai.ts`.
 * Per tract, `p` holds one row per LAI household profile (hh1..hh8):
 *   [income, h_month, autos, vmt, transit_trips, auto_cost, vmt_cost, transit_cost, income_bin]
 * `region` is LAI's region (`area_stfid`, a CBSA code, or a county code for Nantucket); profile incomes are
 * relative to the region's median, so they differ between regions.
 * `mhi` is the tract's ACS median household income (null where ACS suppresses it); `hh` its household count,
 * which weights tracts when the map averages them into towns.
 * `town` is the city/town (2010 county subdivision) holding the tract's internal point, from TIGERweb.
 * `rent` is the tract's renter share (0-1) and `hr` each profile's modeled renter housing cost, $/month;
 * the 2026-dollar conversion uses them to inflate renter and owner housing separately.
 * `med` is the tract's ACS 2012–16 [median gross rent, median owner costs with a mortgage, median monthly housing
 * costs of all occupied homes], $/month, null where ACS suppresses them.
 */
import { tmpdir } from "node:os";
import { AREA, type Feature, type Geometry, LAYER, TIGER, type Tract, arcgis, round4, save } from "./lib.ts";

const COLS = [
  "control_hh_income",
  "model_h_cost",
  "model_autos_per_hh",
  "model_vmt_per_hh",
  "transit_trips",
  "auto_own_cost",
  "vmt_cost",
  "transit_cost",
  "income_bin",
];
const HH = [1, 2, 3, 4, 5, 6, 7, 8];
const FIELDS = [
  "GEOID",
  "COUNTY",
  "area_stfid",
  "median_hh_income",
  "pct_renters",
  "households",
  ...HH.flatMap(n => COLS.map(c => `hh${n}_${c}`)),
  ...HH.map(n => `hh${n}_t_cost`),
  ...HH.flatMap(n => [`hh${n}_model_h_cost_owners`, `hh${n}_model_h_cost_renters`]),
];

type LaiAttrs = {
  GEOID: string;
  COUNTY: string;
  area_stfid: number | null;
  median_hh_income: number | null;
  pct_renters: number;
  households: number | null;
} & {
  [k: `hh${number}_${string}`]: number | null;
};

const tiger = <P>(layer: number, fields: string, geometry: boolean) =>
  arcgis<P>(`${TIGER}/${layer}`, { where: "STATE='25'", outFields: fields, returnGeometry: String(geometry), outSR: 4326 });

function inside(x: number, y: number, geom: Geometry) {
  // Even-odd ray cast over every ring, so holes and multipolygons just work.
  const polys = (geom.type === "MultiPolygon" ? geom.coordinates : [geom.coordinates]) as number[][][][];
  let hit = false;
  for (const ring of polys.flat())
    for (let i = 1; i < ring.length; i++) {
      const [x1, y1] = ring[i - 1],
        [x2, y2] = ring[i];
      if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) hit = !hit;
    }
  return hit;
}

/** Tract GEOID -> town holding its internal point. */
async function towns() {
  const [subs, tracts] = await Promise.all([
    tiger<{ BASENAME: string }>(28, "BASENAME", true),
    tiger<{ GEOID: string; INTPTLAT: string; INTPTLON: string }>(14, "GEOID,INTPTLAT,INTPTLON", false),
  ]);
  const out = new Map<string, string | null>();
  for (const { properties: a } of tracts) {
    const s = subs.find(s => inside(+a.INTPTLON, +a.INTPTLAT, s.geometry));
    // "Braintree Town" etc. are city-form towns' legal names; people say "Braintree".
    out.set(a.GEOID, s ? s.properties.BASENAME.replace(/ Town$/, "") : null);
  }
  return out;
}

// ACS 2016 5-year summary file, MA tracts; read directly because the Census API now needs a key.
const SF = "https://www2.census.gov/programs-surveys/acs/summary_file/2016/data/5_year_seq_by_state/Massachusetts/Tracts_Block_Groups_Only";
// [sequence, 1-based column] (ACS_5yr_Seq_Table_Number_Lookup.txt): B25064_001, B25088_002, B25105_001.
const MEDIANS = [
  ["0106", 60],
  ["0107", 100],
  ["0108", 219],
] as const;
const get = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r;
};

/** Tract GEOID -> MEDIANS values; suppressed cells (empty or ".") -> null. */
async function medians() {
  const tract = new Map<string, string>(); // LOGRECNO -> GEOID, summary level 140 rows only
  for (const m of (await (await get(`${SF}/g20165ma.csv`)).text()).matchAll(/^ACSSF,MA,140,00,(\d{7}),.*14000US(\d{11})/gm)) tract.set(m[1], m[2]);
  const out = new Map<string, (number | null)[]>([...tract.values()].map(g => [g, []]));
  for (const [seq, col] of MEDIANS) {
    const zip = `${tmpdir()}/20165ma${seq}000.zip`;
    await Bun.write(zip, await get(`${SF}/20165ma${seq}000.zip`));
    for (const line of (await Bun.$`unzip -p ${zip} e20165ma${seq}000.txt`.text()).split("\n")) {
      const v = line.split(","),
        g = tract.get(v[5]);
      if (g) out.get(g)!.push(+v[col - 1] > 0 ? +v[col - 1] : null);
    }
  }
  return out;
}

const [feats, town, med] = await Promise.all([
  arcgis<LaiAttrs>(
    LAYER,
    {
      where: AREA,
      outFields: FIELDS.join(","),
      outSR: 4326,
      geometryPrecision: 5,
      maxAllowableOffset: 0.0002, // ~20 m simplification keeps the file small
      orderByFields: "GEOID",
    },
    true,
  ), // POST: the field list is too long for a GET URL.
  towns(),
  medians(),
]);

const out: Feature<Tract>[] = [];
for (const f of feats) {
  const a = f.properties;
  const num = (k: `hh${number}_${string}`) => {
    const v = a[k];
    if (v === null) throw new Error(`${a.GEOID}: ${k} is null`);
    return v;
  };
  const rows: number[][] = [];
  for (const n of HH) {
    const row = COLS.map(c => a[`hh${n}_${c}`]).filter(v => v !== null);
    if (row.length < COLS.length) break;
    // The model's output end: T is exactly the sum of its three cost parts.
    if (Math.abs(row[5] + row[6] + row[7] - num(`hh${n}_t_cost`)) >= 1) throw new Error(`T != sum of parts: ${a.GEOID} hh${n}`);
    rows.push(row.map(round4));
  }
  if (rows.length < 8 || !f.geometry) continue; // unpopulated tracts (water, parks) have no estimates
  if (!a.households) throw new Error(`${a.GEOID}: no households`);
  const r = a.pct_renters / 100;
  const hr = HH.map(n => num(`hh${n}_model_h_cost_renters`));
  // Combined H is exactly the renter-share-weighted mean of renter and owner H; the 2026 conversion relies on it.
  for (const n of HH) {
    const h = r * hr[n - 1] + (1 - r) * num(`hh${n}_model_h_cost_owners`);
    if (Math.abs(h - num(`hh${n}_model_h_cost`)) >= 1) throw new Error(`H != renter/owner mix: ${a.GEOID} hh${n}`);
  }
  out.push({
    type: "Feature",
    geometry: f.geometry,
    properties: {
      geoid: a.GEOID,
      county: a.COUNTY,
      region: a.area_stfid,
      town: town.get(a.GEOID) ?? null,
      mhi: a.median_hh_income,
      hh: a.households,
      rent: round4(r),
      hr: hr.map(round4),
      med: med.get(a.GEOID) ?? [null, null, null],
      p: rows,
    },
  });
}
await save("lai_tracts.geojson", out, `${out.length} of ${feats.length} tracts`);
