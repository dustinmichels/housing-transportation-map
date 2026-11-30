/**
 * Per-tract housing factors for the two 2026 views. Writes data/housing_2026.json: `bun scripts/fetch_housing.ts`.
 *
 * residents[geoid] = [rent, own]: how much faster (>1) or slower (<1) the tract's ACS median gross rent and
 *   with-mortgage owner costs grew than the metro's, from LAI's own 2012–16 tract inputs to ACS 2020–24.
 *   model.js multiplies the metro-wide TO_2026 rent and own factors by it.
 * market[geoid] = [rent, own]: what a household moving in pays in 2026, relative to LAI's housing costs.
 *   Rent: level, not growth. Zillow observed asking rent (ZORI, 2026 average) plus utilities (ACS 2020–24 gross
 *   minus contract rent, to 2026 by Boston CPI-U), over LAI's own tract median gross rent. ZORI's history is
 *   too short for growth: only 19 Boston-area zips start by 2015.
 *   Own: growth, 2015 to 2026, in the monthly cost of buying the area's typical home (ZHVI, 20% down, 30-year
 *   fixed at the year's average Freddie Mac rate) plus non-mortgage owner costs (ACS 2020–24 median for owners
 *   without a mortgage, moved to each year by Boston CPI-U). Mortgage rates were low throughout 2012–16, so
 *   2015 buyers' costs stand in for LAI's sitting owners'.
 *
 * Geography: LAI uses 2010 tracts; ACS 2020–24 and ZCTAs use 2020 ones. 2020 tracts map to 2010 tracts by
 * land-area share × housing units; zips map to 2020 tracts by land-area share.
 */
import { BOSTON } from "../src/model.js";
import { AREA, DATA, LAYER, arcgis, round4 } from "./lib.ts";

const OUT = DATA("housing_2026.json");
const ACS = (t: string) =>
  `https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-${t}.dat`;
const REL = "https://www2.census.gov/geo/docs/maps-data/data/rel2020";
const ZILLOW = "https://files.zillowstatic.com/research/public_csvs";
const FRED = (id: string) => `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=2015-01-01`;
const METRO_2016 = { rent: 1274, own: 2256 }; // ACS 2012–16 metro medians (B25064, B25088_002), methodology.html#y2026

type Num = number | null;
const text = async (url: string) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[xs.length >> 1];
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

/** Yearly average of a monthly FRED series, skipping blank months; 2026 is year to date. */
async function fredYear(id: string, year: string) {
  const rows = (await text(FRED(id)))
    .trim()
    .split("\n")
    .slice(1)
    .map(l => l.split(","));
  return avg(rows.filter(([d, v]) => d.startsWith(year) && v).map(([, v]) => +v))!;
}

/** Zillow zip CSV -> zip -> [2015 average, 2026 average]; Massachusetts rows only. */
async function zillow(path: string) {
  const [head, ...lines] = (await text(`${ZILLOW}/${path}`)).split("\n");
  const cols = head.trim().split(",");
  const out = new Map<string, [Num, Num]>();
  for (const l of lines) {
    // Only the Metro and County columns can hold quoted commas, and they come after RegionName and State.
    const v = l.trim().split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
    if (v[cols.indexOf("State")] !== "MA") continue;
    const yr = (y: string) => avg(cols.flatMap((c, i) => (c.startsWith(y) && v[i] ? [+v[i]] : [])));
    out.set(v[cols.indexOf("RegionName")].padStart(5, "0"), [yr("2015"), yr("2026")]);
  }
  return out;
}

const inMA = (geo: string) => geo.startsWith("1400000US25") || geo === "310M700US14460";

const [lai, b25064, b25058, b25088, b25001, t20t10, z20, zori, zhvi, rate15, rate26, cpi15, cpi24, cpi26] = await Promise.all([
  arcgis<{ GEOID: string; median_gross_rent: Num; median_smoc_mortgage: Num }>(LAYER, {
    where: `${AREA} AND area_stfid = ${BOSTON}`,
    outFields: "GEOID,median_gross_rent,median_smoc_mortgage",
    returnGeometry: "false",
    orderByFields: "GEOID",
  }),
  acs("b25064", inMA), // median gross rent
  acs("b25058", inMA), // median contract rent
  acs("b25088", inMA), // median selected monthly owner costs: E002 with mortgage, E003 without
  acs("b25001", inMA), // housing units
  rel(`${REL}/tract/tab20_tract20_tract10_natl.txt`, r => r.GEOID_TRACT_20.startsWith("25") && +r.AREALAND_PART > 0),
  rel(
    `${REL}/zcta520/tab20_zcta520_tract20_natl.txt`,
    r => r.GEOID_TRACT_20.startsWith("25") && !!r.GEOID_ZCTA5_20 && +r.AREALAND_PART > 0,
  ),
  zillow("zori/Zip_zori_uc_sfrcondomfr_sm_month.csv"),
  zillow("zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv"),
  fredYear("MORTGAGE30US", "2015"),
  fredYear("MORTGAGE30US", "2026"),
  fredYear("CUURA103SA0", "2015"),
  fredYear("CUURA103SA0", "2024"),
  fredYear("CUURA103SA0", "2026"),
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
const zipTo2020 = (v: Map<string, Num>) =>
  blend(
    z20.map(r => ({ from: r.GEOID_ZCTA5_20, to: r.GEOID_TRACT_20, w: +r.AREALAND_PART })),
    v,
  );

// ---- Current residents: tract growth relative to metro growth ----
const metro = b25064.get("310M700US14460")!,
  metroOwn = b25088.get("310M700US14460")!;
const metroRent = metro.B25064_E001! / METRO_2016.rent,
  metroOwnG = metroOwn.B25088_E002! / METRO_2016.own;
const rent24 = to2010(val(b25064, "B25064_E001")),
  own24 = to2010(val(b25088, "B25088_E002"));

// ---- Moving in: asking rent level; growth in the cost of buying the typical home ----
const pmt = (price: number, rate: number) => {
  const r = rate / 1200;
  return (0.8 * price * r) / (1 - (1 + r) ** -360);
};
const gross24 = val(b25064, "B25064_E001"),
  contract24 = val(b25058, "B25058_E001");
const utils = [...gross24].flatMap(([t, g]) => (g != null && contract24.get(t) != null ? [g - contract24.get(t)!] : []));
const zori26 = zipTo2020(new Map([...zori].map(([z, [, b]]) => [z, b])));
const askRent = new Map(
  [...zori26].map(([t, z]) => {
    const u = gross24.get(t) != null && contract24.get(t) != null ? gross24.get(t)! - contract24.get(t)! : median(utils);
    return [t, z + (u * cpi26) / cpi24];
  }),
);
const zhvi15 = zipTo2020(new Map([...zhvi].map(([z, [a]]) => [z, a]))),
  zhvi26 = zipTo2020(new Map([...zhvi].map(([z, [, b]]) => [z, b])));
const other24 = val(b25088, "B25088_E003"); // 2024 dollars
const buyG = new Map<string, Num>();
for (const [t, o] of other24) {
  const [p15, p26] = [zhvi15.get(t), zhvi26.get(t)];
  if (o == null || p15 == null || p26 == null) continue;
  buyG.set(t, (pmt(p26, rate26) + (o * cpi26) / cpi24) / (pmt(p15, rate15) + (o * cpi15) / cpi24));
}
const askRent10 = to2010(askRent),
  mOwn = to2010(buyG);
const mRent = new Map(lai.map(({ properties: p }) => [p.GEOID, askRent10.get(p.GEOID)! / p.median_gross_rent!]));

// ---- Assemble per LAI tract; noisy relative ratios clipped, gaps filled with the metro value ----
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
const mr = finish("market rent", mRent, median([...mRent.values()].filter(Number.isFinite)), true);
const mo = finish("market own", mOwn, median([...mOwn.values()]), false);

const pack = (a: Map<string, number>, b: Map<string, number>) =>
  Object.fromEntries(geoids.map(g => [g, [round4(a.get(g)!), round4(b.get(g)!)]]));
const meta = {
  rate2015: round4(rate15),
  rate2026: round4(rate26),
  cpi2026over2024: round4(cpi26 / cpi24),
  cpi2015over2024: round4(cpi15 / cpi24),
  metroGrowth: { rent: round4(metroRent), own: round4(metroOwnG) },
  fallbacks,
};
await Bun.write(OUT, JSON.stringify({ meta, residents: pack(rr, ro), market: pack(mr, mo) }));
console.log(`${geoids.length} tracts -> ${OUT}`, meta);
