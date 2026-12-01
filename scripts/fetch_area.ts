/**
 * Outlines of the data area: one per LAI region (`region`, as in fetch_lai.ts) plus the whole state (`region: "all"`).
 * Uses every LAI tract fetch_lai.ts queries, including unpopulated ones, so parks don't leave holes.
 * LAI tracts are shoreline-clipped, unlike TIGER counties, whose legal edges run into the ocean.
 * Dissolves by dropping edges two tracts share; what's left is the outer boundary.
 * Writes data/study_area.geojson (MultiLineStrings): `bun scripts/fetch_area.ts`.
 */
import { AREA, LAYER, arcgis, save } from "./lib.ts";

type Pt = number[];
// No maxAllowableOffset: per-feature simplification would break shared edges.
const src = await arcgis<{ COUNTY: string; area_stfid: number | null }>(LAYER, {
  where: AREA,
  outFields: "GEOID,COUNTY,area_stfid",
  outSR: 4326,
  geometryPrecision: 5,
  orderByFields: "GEOID",
});

// Regions are whole counties; unpopulated tracts can lack area_stfid, so take theirs from the county.
const regionOf = new Map(src.filter(f => f.properties.area_stfid !== null).map(f => [f.properties.COUNTY, f.properties.area_stfid!]));
const groups = new Map<number | "all", Pt[][]>([["all", []]]);
for (const f of src) {
  const g = f.geometry as { type: string; coordinates: Pt[][] | Pt[][][] };
  const rings = (g.type === "MultiPolygon" ? (g.coordinates as Pt[][][]).flat() : g.coordinates) as Pt[][];
  const r = regionOf.get(f.properties.COUNTY);
  if (r === undefined) throw new Error(`no region for county ${f.properties.COUNTY}`);
  if (!groups.has(r)) groups.set(r, []);
  groups.get(r)!.push(...rings);
  groups.get("all")!.push(...rings);
}

const key = (a: Pt, b: Pt) => [a.join(), b.join()].sort().join("|");
function outline(rings: Pt[][]) {
  const count = new Map<string, number>();
  for (const r of rings) for (let i = 1; i < r.length; i++) count.set(key(r[i - 1], r[i]), (count.get(key(r[i - 1], r[i])) ?? 0) + 1);
  // Keep runs of consecutive unshared edges, in ring order, as lines.
  const lines: Pt[][] = [];
  for (const r of rings) {
    let run: Pt[] = [];
    for (let i = 1; i < r.length; i++) {
      if (count.get(key(r[i - 1], r[i])) === 1) {
        if (!run.length) run.push(r[i - 1]);
        run.push(r[i]);
      } else if (run.length) (lines.push(run), (run = []));
    }
    if (run.length) lines.push(run);
  }
  return lines;
}

const out = [...groups].map(([region, rings]) => ({
  type: "Feature" as const,
  properties: { region },
  geometry: { type: "MultiLineString", coordinates: outline(rings) },
}));
await save("study_area.geojson", out, `${out.length} area outlines`);
