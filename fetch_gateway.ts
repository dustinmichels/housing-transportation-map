/**
 * Download boundaries of the 26 Massachusetts Gateway Cities (MGL c.23A §3A) from TIGERweb.
 *
 * List: https://www.mass.gov/doc/gatewaycitiesdocx/download
 * Writes viz/data/gateway_cities.geojson, keeping only cities that hold at least one tract in
 * data/boston_lai_tracts.geojson (run fetch_lai.ts first); each feature's `name` is the city.
 * Uses the same 2010 county subdivisions as fetch_lai.ts's `town`, so outlines match tract towns.
 * Run: `bun viz/fetch_gateway.ts`.
 */
import { TIGER, arcgis, save } from "./fetch_lai.ts";

const CITIES = [
  "Attleboro", "Barnstable", "Brockton", "Chelsea", "Chicopee", "Everett", "Fall River",
  "Fitchburg", "Haverhill", "Holyoke", "Lawrence", "Leominster", "Lowell", "Lynn", "Malden",
  "Methuen", "New Bedford", "Peabody", "Pittsfield", "Quincy", "Revere", "Salem",
  "Springfield", "Taunton", "Westfield", "Worcester",
];

// Some cities carry "Town" in their legal name (e.g. "Barnstable Town", "Methuen Town").
const names = CITIES.map(c => `'${c}','${c} Town'`).join(",");
const src = await arcgis<{ BASENAME: string }>(`${TIGER}/28`, {
  where: `STATE='25' AND BASENAME IN (${names})`,
  outFields: "BASENAME",
  outSR: 4326,
  maxAllowableOffset: 0.0002,
  geometryPrecision: 5,
});
const feats = src.map(f => ({
  type: "Feature" as const,
  properties: { name: f.properties.BASENAME.replace(/ Town$/, "") },
  geometry: f.geometry,
}));
const got = new Set(feats.map(f => f.properties.name));
const diff = [...new Set([...CITIES, ...got])].filter(c => !got.has(c) || !CITIES.includes(c));
if (diff.length) throw new Error(`city mismatch: ${diff.join(", ")}`);
const tracts = await Bun.file(`${import.meta.dir}/data/boston_lai_tracts.geojson`).json();
const towns = new Set(tracts.features.map((f: { properties: { town: string | null } }) => f.properties.town));
const inArea = feats.filter(f => towns.has(f.properties.name));
await save(`${import.meta.dir}/data/gateway_cities.geojson`, inArea, `${inArea.length} Gateway Cities in the tract area`);
