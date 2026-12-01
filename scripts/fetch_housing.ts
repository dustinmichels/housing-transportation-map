/**
 * Per-tract housing factors for the 2026 conversion. Writes data/housing_2026.json: `bun scripts/fetch_housing.ts`.
 *
 * residents[geoid] = [rent, own]: how much faster (>1) or slower (<1) the tract's ACS median gross rent and
 *   with-mortgage owner costs grew than the metro's, from LAI's own 2012–16 tract inputs to ACS 2020–24.
 *   model.js multiplies the metro-wide TO_2026 rent and own factors by it.
 *
 * Geography: LAI uses 2010 tracts; ACS 2020–24 uses 2020 ones, mapped to 2010 tracts by land-area share × housing units.
 */
import { BOSTON } from "../src/model.js";
import { AREA, DATA, LAYER, arcgis, round4 } from "./lib.ts";

const OUT = DATA("housing_2026.json");
const ACS = (t: string) =>
  `https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-${t}.dat`;
const REL = "https://www2.census.gov/geo/docs/maps-data/data/rel2020";
const METRO_2016 = { rent: 1274, own: 2256 }; // ACS 2012–16 metro medians (B25064, B25088_002), methodology.html#y2026

type Num = number | null;
const text = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
};
const quantile = (xs: number[], q: number) => xs.slice().sort((a, b) => a - b)[Math.floor(q * (xs.length - 1))];

/** ACS table-based summary file: GEO_ID -> column -> value; negative codes (suppressed, top/bottom-coded flags) -> null. */
async function acs(table: string, keep: (geo: string) => boolean) {
  const [head, ...lines] = (await text(ACS(table))).split("\n");
  const cols = head.trim().split("|");
  const out = new Map<string, Record<string, Num>>();
  for (const l of lines) {
    if (!keep(l.slice(0, l.indexOf("|")))) continue;
    const v = l.trim().split("|");
    out.set(v[0], Object.fromEntries(cols.slice(1).map((c, i) => [c, +v[i + 1] >= 0 ? +v[i + 1] : null])));
  }
  return out;
}

/** Census relationship file rows, as objects keyed by header. */
async function rel(url: string, keep: (row: Record<string, string>) => boolean) {
  const [head, ...lines] = (await text(url)).replace(/^\uFEFF/, "").split("\n");
  const cols = head.trim().split("|");
  return lines
    .filter(Boolean)
    .map(l =>
      Object.fromEntries(
        l
          .trim()
          .split("|")
          .map((v, i) => [cols[i], v]),
      ),
    )
    .filter(keep);
}

const inMA = (geo: string) => geo.startsWith("1400000US25") || geo === "310M700US14460";

const [lai, b25064, b25088, b25001, t20t10] = await Promise.all([
  arcgis<{ GEOID: string; median_gross_rent: Num; median_smoc_mortgage: Num }>(LAYER, {
    where: `${AREA} AND area_stfid = ${BOSTON}`,
    outFields: "GEOID,median_gross_rent,median_smoc_mortgage",
    returnGeometry: "false",
    orderByFields: "GEOID",
  }),
  acs("b25064", inMA), // median gross rent
  acs("b25088", inMA), // median selected monthly owner costs, E002 with mortgage
  acs("b25001", inMA), // housing units
  rel(`${REL}/tract/tab20_tract20_tract10_natl.txt`, r => r.GEOID_TRACT_20.startsWith("25") && +r.AREALAND_PART > 0),
]);
const val = (m: Map<string, Record<string, Num>>, col: string) =>
  // "1400000US25025000101" -> "25025000101"
  new Map([...m].filter(([g]) => g.startsWith("1400000US")).map(([g, r]) => [g.slice(9), r[col]]));
const hu = val(b25001, "B25001_E001");

/** Mean over the zips (or 2020 tracts) overlapping each target, weighted by w; targets with no data are left out. */
function blend(parts: { from: string; to: string; w: number }[], v: Map<string, Num>) {
  const sum = new Map<string, [number, number]>();
  for (const { from, to, w } of parts) {
    const x = v.get(from);
    if (x == null || !(w > 0)) continue;
    const s = sum.get(to) ?? [0, 0];
    sum.set(to, [s[0] + x * w, s[1] + w]);
  }
  return new Map([...sum].map(([k, [a, b]]) => [k, a / b]));
}
const to2010 = (v: Map<string, Num>) =>
  blend(
    t20t10.map(r => ({
      from: r.GEOID_TRACT_20,
      to: r.GEOID_TRACT_10,
      w: (+r.AREALAND_PART / +r.AREALAND_TRACT_20) * (hu.get(r.GEOID_TRACT_20) ?? 0),
    })),
    v,
  );

// ---- Tract growth relative to metro growth ----
const metro = b25064.get("310M700US14460")!,
  metroOwn = b25088.get("310M700US14460")!;
const metroRent = metro.B25064_E001! / METRO_2016.rent,
  metroOwnG = metroOwn.B25088_E002! / METRO_2016.own;
const rent24 = to2010(val(b25064, "B25064_E001")),
  own24 = to2010(val(b25088, "B25088_E002"));
// ---- Assemble per LAI tract; noisy ratios clipped, gaps filled with the metro value ----
const geoids = lai.map(f => f.properties.GEOID);
const relRent = new Map(lai.map(({ properties: p }) => [p.GEOID, rent24.get(p.GEOID)! / p.median_gross_rent! / metroRent]));
const relOwn = new Map(lai.map(({ properties: p }) => [p.GEOID, own24.get(p.GEOID)! / p.median_smoc_mortgage! / metroOwnG]));
const fallbacks: Record<string, number> = {};
// shortcut: clip to the 5th–95th percentile against small-sample ACS medians; shrink by margin of error if it matters.
function finish(name: string, m: Map<string, number>, fill: number, clip: boolean) {
  const ok = geoids.map(g => m.get(g)!).filter(Number.isFinite);
  const [lo, hi] = clip ? [quantile(ok, 0.05), quantile(ok, 0.95)] : [-Infinity, Infinity];
  fallbacks[name] = geoids.length - ok.length;
  return new Map(
    geoids.map(g => {
      const v = m.get(g)!;
      return [g, Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fill];
    }),
  );
}
const rr = finish("residents rent", relRent, 1, true),
  ro = finish("residents own", relOwn, 1, true);

const pack = (a: Map<string, number>, b: Map<string, number>) =>
  Object.fromEntries(geoids.map(g => [g, [round4(a.get(g)!), round4(b.get(g)!)]]));
const meta = { metroGrowth: { rent: round4(metroRent), own: round4(metroOwnG) }, fallbacks };
await Bun.write(OUT, JSON.stringify({ meta, residents: pack(rr, ro) }));
console.log(`${geoids.length} tracts -> ${OUT}`, meta);
