/**
 * Outline of the data area: every LAI tract fetch_lai.ts queries (MA part of CBSA 14460, i.e. Essex,
 * Middlesex, Norfolk, Plymouth and Suffolk counties), including unpopulated ones, so parks don't leave holes.
 * LAI tracts are shoreline-clipped, unlike TIGER counties, whose legal edges run into the ocean.
 * Dissolves by dropping edges two tracts share; what's left is the outer boundary.
 * Writes viz/data/study_area.geojson (one MultiLineString): `bun viz/fetch_area.ts`.
 */
import { LAYER, AREA, arcgis, save } from "./fetch_lai.ts";

type Pt = number[];
// No maxAllowableOffset: per-feature simplification would break shared edges. Under 1000 tracts: one page.
const src = await arcgis(LAYER, { where: AREA, outFields: "GEOID", outSR: 4326, geometryPrecision: 5 });

const rings = src.flatMap(f => {
  const g = f.geometry as { type: string; coordinates: Pt[][] | Pt[][][] };
  return (g.type === "MultiPolygon" ? (g.coordinates as Pt[][][]).flat() : g.coordinates) as Pt[][];
});
const key = (a: Pt, b: Pt) => [a.join(), b.join()].sort().join("|");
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
await save(`${import.meta.dir}/data/study_area.geojson`,
  [{ type: "Feature", properties: {}, geometry: { type: "MultiLineString", coordinates: lines } }],
  `study area outline, ${lines.length} lines`);
