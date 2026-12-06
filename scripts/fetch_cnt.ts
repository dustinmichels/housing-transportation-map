/**
 * Join CNT's H+T Index 2022 tables (data/htaindex2022_data_{tracts,places}_25.zip, downloaded by hand from
 * https://htaindex.cnt.org/download/) to 2020 shapes from TIGERweb.
 *
 * Writes data/cnt_{tracts,places}.geojson: `bun scripts/fetch_cnt.ts` (after fetch_towns.ts, for town names).
 * Per area (see CntArea): `region` is CNT's CBSA name; `name` is the town holding the area's internal point, or for
 * places CNT's place name. Per-household fields are [regional typical (AMI), regional moderate (80% AMI), national
 * typical] households; every value is null where CNT has no estimate (no households).
 */
import { $ } from "bun";
import { type CntArea, DATA, type Feature, type TownShape, arcgis, inside, save } from "./lib.ts";

const TIGER20 = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2020/MapServer";
// CNT table suffix -> TIGERweb layers holding its shapes (places: incorporated places + census-designated places).
const UNITS = [
  { unit: "tracts", what: "tracts", layers: [6] },
  { unit: "places", what: "places", layers: [26, 28] },
];
const HHS = ["ami", "80ami", "nmi"];
// Output field -> CSV column; per-household ones take the HHS suffixes.
const PER_HH = { ht: "ht", h: "h", t: "t", tcost: "t_cost", autos: "autos_per_hh", vmt: "vmt_per_hh", transit: "pct_transit_commuters" };
const SINGLE = {
  hcost: "h_cost",
  rent: "median_gross_rent",
  smoc: "median_smoc",
  co2: "co2_per_hh_local",
  compact: "compact_ndx",
  jobs: "emp_ovrll_ndx",
};

// CNT quotes text cells, and wraps the GEOID in extra quotes ("""250092103023"""); no cell holds a real quote.
const cells = (line: string) => [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map(m => m[1].replaceAll('"', ""));
const num = (v: string) => (v === "" ? null : +v);
const towns: Feature<TownShape>[] = (await Bun.file(DATA("towns.geojson")).json()).features;

for (const { unit, what, layers } of UNITS) {
  const [head, ...lines] = (await $`unzip -p ${DATA(`htaindex2022_data_${unit}_25.zip`)}`.text()).trim().split(/\r?\n/);
  const cols = cells(head);
  const rows = new Map(
    lines.map(l => {
      const c = cells(l);
      if (c.length !== cols.length) throw new Error(`bad CSV row: ${l}`);
      return [c[0], Object.fromEntries(cols.map((k, i) => [k, c[i]]))];
    }),
  );
  const shapes = (
    await Promise.all(
      layers.map(n =>
        arcgis<{ GEOID: string; INTPTLAT: string; INTPTLON: string }>(`${TIGER20}/${n}`, {
          where: "STATE='25'",
          outFields: "GEOID,INTPTLAT,INTPTLON",
          outSR: 4326,
          geometryPrecision: 5,
          maxAllowableOffset: 0.0002, // ~20 m simplification keeps the file small
          orderByFields: "GEOID",
        }),
      ),
    )
  ).flat();

  const out: Feature<CntArea>[] = [];
  for (const { properties: a, geometry } of shapes) {
    const r = rows.get(a.GEOID);
    if (!r) continue; // water-only areas are not in CNT's table
    out.push({
      type: "Feature",
      geometry,
      properties: {
        geoid: a.GEOID,
        region: r.cbsa || null,
        name: r.name ?? towns.find(t => inside(+a.INTPTLON, +a.INTPTLAT, t.geometry))?.properties.name ?? null,
        hh: +r.households,
        ...(Object.fromEntries(Object.entries(PER_HH).map(([k, c]) => [k, HHS.map(h => num(r[`${c}_${h}`]))])) as Pick<
          CntArea,
          keyof typeof PER_HH
        >),
        ...(Object.fromEntries(Object.entries(SINGLE).map(([k, c]) => [k, num(r[c])])) as Pick<CntArea, keyof typeof SINGLE>),
      },
    });
  }
  if (out.length !== rows.size) console.warn(`${rows.size - out.length} CSV ${what} have no TIGER 2020 shape`);
  await save(`cnt_${unit}.geojson`, out, `${out.length} ${what}`);
}
