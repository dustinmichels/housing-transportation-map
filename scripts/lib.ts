// Shared by the fetch_*.ts data scripts: ArcGIS REST paging, GeoJSON output, common sources.

export const LAYER = "https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/Location_Affordability_Index_v3/FeatureServer/0";
export const AREA = "GEOID LIKE '25%'"; // every Massachusetts tract
export const TIGER = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2010/MapServer";

/** Absolute path of a file in data/. */
export const DATA = (file: string) => `${import.meta.dir}/../data/${file}`;

export const round4 = (v: number) => +v.toFixed(4);

export type Geometry = { type: string; coordinates: unknown };
export type Feature<P = object> = { type: "Feature"; properties: P; geometry: Geometry };

/** data/lai_tracts.geojson properties, written by fetch_lai.ts (field docs there). */
export type Tract = {
  geoid: string;
  county: string;
  region: number | null;
  town: string | null;
  mhi: number | null;
  hh: number;
  rent: number;
  jobs: number;
  retail: number;
  med: (number | null)[];
  p: number[][];
};
/** data/towns.geojson properties, written by fetch_towns.ts. `tract`: for a town holding no tract's internal point,
 * the tract holding the town's own internal point, whose values the town shows. */
export type TownShape = { name: string; county: string; region: number | null; tract?: string };
/** data/cnt_{tracts,places}.geojson properties, written by fetch_cnt.ts. `name`: town holding the area's
 * internal point, or the place's name. Arrays: [regional typical, regional moderate,
 * national typical] household. ht/h/t: % of income; tcost: $/year; vmt: miles/year; transit: % of commuters;
 * hcost: CNT's tenure-weighted mix of smoc and rent; hcost/rent/smoc: $/month; smoc: owners with a mortgage;
 * co2: tonnes/year/household; compact/jobs: CNT 0-10 scores (national percentile / 10). */
export type CntArea = {
  geoid: string;
  region: string | null;
  name: string | null;
  hh: number;
  ht: (number | null)[];
  h: (number | null)[];
  t: (number | null)[];
  tcost: (number | null)[];
  autos: (number | null)[];
  vmt: (number | null)[];
  transit: (number | null)[];
  hcost: number | null;
  rent: number | null;
  smoc: number | null;
  co2: number | null;
  compact: number | null;
  jobs: number | null;
};

/** Whether point (x, y) lies in a Polygon or MultiPolygon. */
export function inside(x: number, y: number, geom: Geometry) {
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

/** GeoJSON features from an ArcGIS REST layer's query endpoint, every page. POST for long field lists. */
export async function arcgis<P>(layer: string, params: Record<string, string | number>, post = false): Promise<Feature<P>[]> {
  const out: Feature<P>[] = [];
  for (;;) {
    const body = new URLSearchParams({
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
      resultOffset: String(out.length),
      f: "geojson",
    });
    const opts = { signal: AbortSignal.timeout(120_000) };
    const r = await (post ? fetch(`${layer}/query`, { ...opts, method: "POST", body }) : fetch(`${layer}/query?${body}`, opts));
    if (!r.ok) throw new Error(`${layer}: HTTP ${r.status}`);
    const j = await r.json();
    // ArcGIS reports query errors with HTTP 200.
    if (!j.features) throw new Error(`${layer}: ${JSON.stringify(j.error ?? j)}`);
    out.push(...j.features); // shortcut: attribute types are trusted from outFields, not validated
    if (!(j.exceededTransferLimit ?? j.properties?.exceededTransferLimit)) return out;
    // Pages are only consistent under a fixed order.
    if (!params.orderByFields) throw new Error(`${layer}: over one page; pass orderByFields`);
  }
}

/** Writes a FeatureCollection to data/<file> and logs `<what> -> <path> (<size>)`. */
export async function save(file: string, features: Feature[], what: string) {
  const path = DATA(file);
  await Bun.write(path, JSON.stringify({ type: "FeatureCollection", features }));
  console.log(`${what} -> ${path} (${Math.floor(Bun.file(path).size / 1024)} KiB)`);
}
