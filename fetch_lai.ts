/**
 * Download HUD/DOT Location Affordability Index v3 for Boston-area tracts.
 *
 * Boston area = the Massachusetts part of the Boston-Cambridge-Newton CBSA (14460):
 * Essex, Middlesex, Norfolk, Plymouth and Suffolk counties.
 * Writes viz/data/boston_lai_tracts.geojson: `bun viz/fetch_lai.ts`.
 * Per tract, `p` holds one row per LAI household profile (hh1..hh8):
 *   [income, h_month, autos, vmt, transit_trips, auto_cost, vmt_cost, transit_cost, income_bin]
 * `mhi` is the tract's ACS median household income (null where ACS suppresses it).
 * `town` is the city/town (2010 county subdivision) holding the tract's internal point, from TIGERweb.
 * `rent` is the tract's renter share (0-1) and `hr` each profile's modeled renter housing cost, $/month;
 * the 2026-dollar conversion uses them to inflate renter and owner housing separately.
 */

export const LAYER = "https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Location_Affordability_Index_v3/FeatureServer/0";
export const AREA = "GEOID LIKE '25%' AND area_stfid = 14460"; // MA part of the Boston CBSA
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
  "GEOID", "COUNTY", "median_hh_income", "pct_renters",
  ...HH.flatMap(n => COLS.map(c => `hh${n}_${c}`)),
  ...HH.map(n => `hh${n}_t_cost`),
  ...HH.flatMap(n => [`hh${n}_model_h_cost_owners`, `hh${n}_model_h_cost_renters`]),
];
const OUT = `${import.meta.dir}/data/boston_lai_tracts.geojson`;
export const TIGER = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2010/MapServer";
const COUNTIES = "('009','017','021','023','025')";

type Geometry = { type: string; coordinates: unknown };
type Feature<P = object> = { type: "Feature"; properties: P; geometry: Geometry };
type LaiAttrs = { GEOID: string; COUNTY: string; median_hh_income: number | null; pct_renters: number } & {
  [k: `hh${number}_${string}`]: number | null;
};

/** GeoJSON features from an ArcGIS REST layer's query endpoint. POST for long field lists. */
export async function arcgis<P>(layer: string, params: Record<string, string | number>, post = false): Promise<Feature<P>[]> {
  const body = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), f: "geojson" });
  const opts = { signal: AbortSignal.timeout(120_000) };
  const r = await (post ? fetch(`${layer}/query`, { ...opts, method: "POST", body }) : fetch(`${layer}/query?${body}`, opts));
  if (!r.ok) throw new Error(`${layer}: HTTP ${r.status}`);
  const j = await r.json();
  // ArcGIS reports query errors with HTTP 200.
  if (!j.features) throw new Error(`${layer}: ${JSON.stringify(j.error ?? j)}`);
  return j.features as Feature<P>[]; // shortcut: attribute types are trusted from outFields, not validated
}

/** Writes a FeatureCollection and logs `<what> -> <path> (<size>)`. */
export async function save(path: string, features: Feature[], what: string) {
  await Bun.write(path, JSON.stringify({ type: "FeatureCollection", features }));
  console.log(`${what} -> ${path} (${Math.floor(Bun.file(path).size / 1024)} KiB)`);
}

const tiger = <P>(layer: number, fields: string, geometry: boolean) =>
  arcgis<P>(`${TIGER}/${layer}`, {
    where: `STATE='25' AND COUNTY IN ${COUNTIES}`,
    outFields: fields,
    returnGeometry: String(geometry),
    outSR: 4326,
  });

function inside(x: number, y: number, geom: Geometry) {
  // Even-odd ray cast over every ring, so holes and multipolygons just work.
  const polys = (geom.type === "MultiPolygon" ? geom.coordinates : [geom.coordinates]) as number[][][][];
  let hit = false;
  for (const ring of polys.flat())
    for (let i = 1; i < ring.length; i++) {
      const [x1, y1] = ring[i - 1], [x2, y2] = ring[i];
      if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) hit = !hit;
    }
  return hit;
}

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

const round4 = (v: number) => +v.toFixed(4);

async function main() {
  const feats: Feature<LaiAttrs>[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await arcgis<LaiAttrs>(LAYER, {
      where: AREA,
      outFields: FIELDS.join(","),
      outSR: 4326,
      geometryPrecision: 5,
      maxAllowableOffset: 0.0002, // ~20 m simplification keeps the file small
      resultOffset: offset,
      resultRecordCount: 1000,
      orderByFields: "GEOID",
    }, true); // POST: the field list is too long for a GET URL.
    feats.push(...page);
    if (page.length < 1000) break;
  }

  const town = await towns();
  const out: Feature[] = [];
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
        town: town.get(a.GEOID) ?? null,
        mhi: a.median_hh_income,
        rent: round4(r),
        hr: hr.map(round4),
        p: rows,
      },
    });
  }
  await save(OUT, out, `${out.length} of ${feats.length} tracts`);
}

if (import.meta.main) await main();
