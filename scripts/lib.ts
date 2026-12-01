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
  hr: number[];
  med: (number | null)[];
  p: number[][];
};
/** data/towns.geojson properties, written by fetch_towns.ts. */
export type TownShape = { name: string; county: string; region: number | null };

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
