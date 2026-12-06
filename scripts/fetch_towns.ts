/**
 * Download Massachusetts city/town boundaries (2010 county subdivisions, the same as fetch_lai.ts's `town`,
 * so outlines match tract towns) from TIGERweb, for towns in data/lai_tracts.geojson's area (run fetch_lai.ts first),
 * and writes:
 * - data/towns.geojson: `name`, plus `county` and `region` from its tracts; the map's town view. A small town holding
 *   no tract's internal point gets `tract`, the tract holding its own internal point, and shows that tract's values.
 * - data/gateway_cities.geojson: the 26 Gateway Cities (MGL c.23A §3A) among them; `name`.
 *   List: https://www.mass.gov/doc/gatewaycitiesdocx/download
 * Run: `bun scripts/fetch_towns.ts`.
 */
import { DATA, type Feature, TIGER, type TownShape, type Tract, arcgis, inside, save } from "./lib.ts";

const CITIES = [
  "Attleboro",
  "Barnstable",
  "Brockton",
  "Chelsea",
  "Chicopee",
  "Everett",
  "Fall River",
  "Fitchburg",
  "Haverhill",
  "Holyoke",
  "Lawrence",
  "Leominster",
  "Lowell",
  "Lynn",
  "Malden",
  "Methuen",
  "New Bedford",
  "Peabody",
  "Pittsfield",
  "Quincy",
  "Revere",
  "Salem",
  "Springfield",
  "Taunton",
  "Westfield",
  "Worcester",
];

const src = await arcgis<{ BASENAME: string; INTPTLAT: string; INTPTLON: string }>(`${TIGER}/28`, {
  where: "STATE='25'",
  outFields: "BASENAME,INTPTLAT,INTPTLON",
  outSR: 4326,
  maxAllowableOffset: 0.0002,
  geometryPrecision: 5,
  orderByFields: "GEOID",
});
const tracts: Feature<Tract>[] = (await Bun.file(DATA("lai_tracts.geojson")).json()).features;
const placeOf = new Map(tracts.map(({ properties: p }) => [p.town, { county: p.county, region: p.region }]));
// "Braintree Town" etc. are city-form towns' legal names; people say "Braintree".
const all = src.map(({ properties: p, geometry }) => ({
  name: p.BASENAME.replace(/ Town$/, ""),
  x: +p.INTPTLON,
  y: +p.INTPTLAT,
  geometry,
}));
const missing = CITIES.filter(c => !all.some(t => t.name === c));
if (missing.length) throw new Error(`Gateway Cities not in TIGER: ${missing.join(", ")}`);
const towns: Feature<TownShape>[] = all.flatMap(t => {
  const own = placeOf.get(t.name);
  if (own) return [{ type: "Feature" as const, properties: { name: t.name, ...own }, geometry: t.geometry }];
  // Water-only subdivisions and towns outside the tract area hold no tract either way.
  const host = tracts.find(f => inside(t.x, t.y, f.geometry))?.properties;
  if (!host) return [];
  const properties = { name: t.name, county: host.county, region: host.region, tract: host.geoid };
  return [{ type: "Feature" as const, properties, geometry: t.geometry }];
});
// The map keys towns by name.
if (new Set(towns.map(t => t.properties.name)).size !== towns.length) throw new Error("duplicate town names");
await save("towns.geojson", towns, `${towns.length} towns in the tract area`);
const gateway = towns.filter(t => CITIES.includes(t.properties.name)).map(t => ({ ...t, properties: { name: t.properties.name } }));
await save("gateway_cities.geojson", gateway, `${gateway.length} Gateway Cities in the tract area`);
