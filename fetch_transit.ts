/**
 * Download MBTA rail lines (subway, light rail, commuter rail) from MassGIS.
 *
 * Writes viz/data/mbta_lines.geojson; each feature's `line` is RED, ORANGE, BLUE, GREEN or CR.
 * Silver Line (bus) and seasonal commuter rail (CapeFLYER, Foxboro) are left out.
 * Run: `bun viz/fetch_transit.ts`.
 */
import { arcgis, save } from "./fetch_lai.ts";

const AGOL = "https://arcgisserver.digital.mass.gov/arcgisserver/rest/services/AGOL";

const query = (layer: string, where: string, field: string) =>
  arcgis<{ LINE: string }>(`${AGOL}/${layer}`, {
    where,
    outFields: field,
    outSR: 4326,
    maxAllowableOffset: 0.0001, // ~10 m; plenty at regional zoom
    geometryPrecision: 5,
  });

// Layer 6 is the regional-scale (1:150k-2M) version of the rapid transit lines.
const [rt, cr] = await Promise.all([
  query("MBTA_Rapid_Transit/MapServer/6", "LINE <> 'SILVER'", "LINE"),
  query("MBTA_Commuter_Rail/MapServer/3", "COMMRAIL = 'Y'", "COMMRAIL"),
]);
const feats = [
  ...rt.map(f => ({ type: "Feature" as const, properties: { line: f.properties.LINE }, geometry: f.geometry })),
  ...cr.map(f => ({ type: "Feature" as const, properties: { line: "CR" }, geometry: f.geometry })),
];
const lines = [...new Set(feats.map(f => f.properties.line))].sort().join();
if (lines !== "BLUE,CR,GREEN,ORANGE,RED") throw new Error(`unexpected lines: ${lines}`);
await save(`${import.meta.dir}/data/mbta_lines.geojson`, feats, `${rt.length} rapid transit + ${cr.length} commuter rail`);
