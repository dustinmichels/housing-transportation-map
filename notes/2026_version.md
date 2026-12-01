# The 2026-dollar version (removed)

The explorer used to have a **Dollars** switch ("LAI (2016)" / "Projected (2026)") that
restated every dollar figure for the 904 Greater Boston tracts from LAI's 2016 dollars to
estimated 2026 dollars. It was removed on 2026-11-30. This note records what it did, how,
where the numbers came from, what it showed, and where the code lived, so it can be rebuilt.

The last commit that contains it is `252202e` ("convert to ts"); the working tree at removal
also had small uncommitted UI tweaks on top. The full code is reproduced at the end of this file.

## What it was

- A two-chip radio group (`#year`, values `2016` / `2026`) in the sidebar, section 3 "Dollars",
  with the note: "2026 shows what existing tenants and owners pay, not today's asking prices.
  Car costs unchanged. Greater Boston only." and a link to `methodology.html#y2026`.
- Greater Boston only (LAI region `area_stfid` 14460, the Massachusetts part of the
  Boston–Cambridge–Newton CBSA). The factors are Boston-metro ones, so in other regions the
  2026 chip was disabled and switching region reset it to 2016.
- Converted: every household income, housing cost, car cost, per-mile cost and transit cost,
  plus the observed tract medians (income, rent, owner costs, all-homes housing cost).
- Not converted: cars, miles driven, transit trips and where households live. These stayed
  LAI's 2012–16 model predictions ("behavior is frozen").
- Housing meant what LAI measures: what **current** tenants and owners pay (ACS median gross
  rent, with-mortgage owner costs), not what a household moving in today would pay at asking
  rents or current prices and mortgage rates. An earlier iteration had separate "resident" and
  "moving in" toggles; they were merged into this one resident-based view because it matches
  the 2016 data.
- UI tags: the legend title, the panel subtitle and the ACS cards got " · est. 2026 $" or
  "scaled to 2026 by …" text. The 2026 chip had a dotted border (`styles.css`).
- Town view worked too: each tract was converted first (with its own housing growth), then
  averaged into towns.

## Method

Each part of H and T got its own factor from the published series that best matched it.

| Part                                  | Factor     | From → to                                        | Source                                                                                                                                                    |
| ------------------------------------- | ---------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Income (households and tract medians) | × 1.569    | $77,809 → $118,759, then × 1.028                 | ACS B19013, Boston metro median household income: 2012–16 5-year (LAI's own 100% figure) → 2025 1-year; then Boston CPI-U, Jan–Sep 2026 over Jan–Sep 2025 |
| Housing, renter part                  | × 1.807    | $1,274 → $2,221, then × 1.036                    | ACS B25064 metro median gross rent, same years; then Boston CPI rent of primary residence, Jan–Oct                                                        |
| Housing, owner part                   | × 1.451    | $2,256 → $3,184, then × 1.028                    | ACS B25088 metro median owner costs with a mortgage (LAI's `median_smoc_mortgage` input), same years; then Boston CPI-U                                   |
| Per car: depreciation                 | × 1.243    | 2016 → 2026, Jan–Oct                             | CPI new and used motor vehicles, U.S.                                                                                                                     |
| Per car: finance                      | × 2.223    | 4.14% → 7.40% loan rate                          | Fed G.19 60-month new-car loan rate, × the depreciation factor                                                                                            |
| Per car: fixed ownership              | × 1.795    | 2016 → 2026, Jan–Oct                             | CPI motor vehicle insurance, U.S.                                                                                                                         |
| Per mile: fuel                        | $3.817/gal | LAI's $3.745 (2014) → Jan–Oct 2026 average       | EIA New England regular retail gasoline, monthly                                                                                                          |
| Per mile: upkeep                      | × 1.716    | 2014 → 2026, Jan–Oct                             | CPI motor vehicle maintenance and repair, U.S. (LAI prices upkeep as a ratio to 2014 fuel cost)                                                           |
| Transit, per trip                     | × 1.071    | $1.49 → $1.60 fare revenue per trip, 2015 → 2025 | NTD time series 2.1, Boston urbanized area, demand response excluded                                                                                      |

CPI comparisons used the same months in both years. ACS figures were for the whole
Boston–Cambridge–Newton metro (New Hampshire included), the same area as LAI's median income.

### Formulas

```
H 2026        = renter share × renter H × 1.807 × k_rent + (H − renter share × renter H) × 1.451 × k_own
per car 2026  = per car × (depreciation × 1.243 + finance × 2.223 + fixed × 1.795) ÷ their sum
per mile 2026 = $3.817 ÷ 21.6 mpg + (per mile − $3.745 ÷ 21.6 mpg) × 1.716
transit 2026  = transit × 1.071
income 2026   = income × 1.569

depreciation, finance, fixed: LAI Table 13 dollars for the household's car-cost group
car-cost group: still chosen on LAI-dollar income (2026 income ÷ 1.569)
```

This relied on LAI's combined housing cost being exactly the renter-share-weighted mean of its
renter and owner housing costs (`pct_renters` × `hh*_model_h_cost_renters` + owner share ×
`hh*_model_h_cost_owners`), checked within $1 for every tract and household at download. It used
the tract field `rent` (renter share, 0–1; still stored, since town medians are weighted by it) and
the extra field `hr` (each profile's renter housing cost, $/month; removed with the 2026 view).

Observed maps converted the same way: tract income × 1.569; median rent × 1.807 × k_rent; owner
costs × 1.451 × k_own; the all-homes median by both, blended by the tract's renter share
(shortcut: not that median's own ACS growth).

### Per-tract housing growth (`k_rent`, `k_own`)

The housing factors above are metro-wide; `scripts/fetch_housing.ts` adjusted them per tract by
how much faster or slower the tract grew than the metro, from LAI's own 2012–16 tract inputs
(`median_gross_rent`, `median_smoc_mortgage`) to the ACS 2020–24 5-year medians (B25064, B25088
with a mortgage). Output: `data/housing_2026.json`, `{ meta, residents: { geoid: [k_rent, k_own] } }`.

```
k_rent = (tract gross rent 2020–24 ÷ tract gross rent 2012–16) ÷ (metro: $2,023 ÷ $1,274 = 1.588)
k_own  = (tract owner costs 2020–24 ÷ tract owner costs 2012–16) ÷ (metro: $2,977 ÷ $2,256 = 1.320)
```

- ACS 2020–24 uses 2020 tracts; each 2010 tract took the mean of the overlapping 2020 tracts,
  weighted by shared land area × housing units (Census `tab20_tract20_tract10_natl.txt`, B25001).
- Clipped to the 5th–95th percentile: 0.69–1.38 for rent, 0.81–1.25 for owners.
- Tracts with a suppressed median (60 for rent, 21 for owners) kept the metro factor, k = 1.
- File meta at removal: `{"metroGrowth":{"rent":1.5879,"own":1.3196},"fallbacks":{"residents rent":60,"residents own":21}}`.

Why per tract: ACS 5-year medians for the 139 towns in the five counties, 2012–16 to 2020–24,
showed housing costs rose 30% in the most owner-heavy quarter of towns and 45% in the most
renter-heavy quarter. Single metro-wide factors predicted 34% and 43% and missed individual towns
by 7 points on average (Revere rose 52% vs 43% predicted; Newton 23% vs 37%).

### Car costs by group

| Group | Per car, LAI | Per car, 2026 | Per mile, LAI | Per mile, 2026 |
| ----- | ------------ | ------------- | ------------- | -------------- |
| 1     | $3,457       | $4,777        | $0.235        | $0.282         |
| 2     | $3,697       | $5,186        | $0.229        | $0.273         |
| 3     | $3,896       | $5,501        | $0.229        | $0.272         |
| 4     | $4,088       | $5,773        | $0.229        | $0.273         |
| 5     | $4,618       | $6,469        | $0.239        | $0.289         |

Median transit cost per trip, by household: $0.80–$0.87 in LAI dollars, $0.85–$0.93 in 2026.

## What it showed

Medians across Greater Boston tracts, unweighted.

| Household                  | Income, 2026 | H: LAI → 2026 | T: LAI → 2026 | H+T: LAI → 2026 | Tracts at 45%+ |
| -------------------------- | ------------ | ------------- | ------------- | --------------- | -------------- |
| Median-income family       | $122,082     | 26.7 → 26.6%  | 18.9 → 15.8%  | 45.8 → 42.5%    | 58 → 20%       |
| Very low-income individual | $18,640      | 54.1 → 54.7%  | 50.3 → 42.1%  | 104.1 → 98.1%   | 100 → 100%     |
| Working individual         | $61,042      | 30.2 → 30.6%  | 21.3 → 17.9%  | 51.7 → 48.6%    | 91 → 85%       |
| Single professional        | $164,811     | 19.4 → 19.1%  | 9.5 → 8.1%    | 29.0 → 27.3%    | 0 → 0%         |
| Retired couple             | $97,666      | 34.3 → 33.5%  | 11.5 → 9.8%   | 46.0 → 43.5%    | 57 → 35%       |
| Single-parent family       | $61,042      | 39.0 → 39.1%  | 24.8 → 20.8%  | 64.3 → 60.1%    | 100 → 99%      |
| Moderate-income family     | $97,666      | 31.7 → 31.4%  | 17.0 → 14.3%  | 49.0 → 45.9%    | 79 → 62%       |
| Dual-professional family   | $183,124     | 22.4 → 22.0%  | 14.1 → 11.9%  | 36.7 → 34.1%    | 0 → 0%         |

Findings as written on the methodology page:

- **Suburbs gained, the core lost.** Housing's share of income fell 1.9 points on average in the
  255 tracts with under 20% renters and rose 2.7 points in the 194 tracts with 60%+ renters.
  Renter costs rose 81% and owner costs 45%, against 57% income growth. Suburban owners (many
  with low-rate mortgages) gained on their incomes; core renters lost ground. This described
  people who stayed put, not access for newcomers. The equal-count color classes (about 25% to
  30% on the Housing map) exaggerated the shift: a 1–2 point move changed a tract one or two classes.
- **Transportation's share fell, on paper.** Incomes grew 57%, car costs about 40%, per-mile
  costs about 20%, fares 7%, so T's share fell for every household (18.9% → 15.8% for the
  median-income family). A price effect only; remote work and lower post-2020 ridership are not in it.
- **Threshold effect.** The median-income family's 2016 median sat just above 45%, so a
  3-point move dropped its share of tracts at 45%+ from 58% to 20%. Cite medians, not counts.

## Known limits (why it was fragile)

- Behavior frozen at LAI's 2012–16 predictions.
- Tract ACS medians are noisy and ratios of two are noisier; clipping helps but single tracts can be off.
- Medians are not unit prices: they move with the mix of homes and households.
- 2026 was partly projected: ACS stops at 2025, so income and housing were carried into 2026 by
  Boston CPI (no real income growth assumed); NTD stops at 2025, so fares are 2025's; NTD 2015
  stood in for LAI's 2014.
- National car indexes (U.S. CPI, not Massachusetts) and LAI's fixed 21.6 mpg, which overstates 2026 fuel cost.
- Greater Boston only; other LAI regions would need their own metro factors.

## Where it lived

| File                                     | What                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html`                             | Sidebar section 3 "Dollars": `#year` chips and note                                                                                                                                                                                                                                                                                                                 |
| `src/main.ts`                            | `year`, `incF`, `yrTag` state; `setYear()`; `lai = { 2016, 2026 }` views; fetch of `data/housing_2026.json`; region switch resetting to 2016; " · est. 2026 $" tags in legend and panel; `compute(…, incF)`                                                                                                                                                         |
| `src/model.ts`                           | `TO_2026`, `CAR` (LAI Table 13), `MPG`, `LAI_GAS`, `convert()`; `compute()`'s `incF` argument                                                                                                                                                                                                                                                                       |
| `src/model.test.ts`                      | Unit factors change nothing; renter/owner housing inflate separately; per-tract factors scale only that tract; `housing_2026.json` positive for every Boston tract; converted T reproduced when binning on LAI-dollar income; medians scale by tract factors; unit costs cover all five groups in the 2026 view                                                     |
| `src/styles.css`                         | Dotted border on the 2026 chip                                                                                                                                                                                                                                                                                                                                      |
| `scripts/fetch_housing.ts`               | Builds `data/housing_2026.json`; run last in `bun run data`                                                                                                                                                                                                                                                                                                         |
| `scripts/fetch_lai.ts`, `scripts/lib.ts` | Per-profile owner/renter housing fields fetched; `hr` stored per tract; the renter/owner mix check                                                                                                                                                                                                                                                                  |
| `methodology.html`                       | Glance rows, source-table group "Used for the 2026 conversion", extraction notes on `rent`/`hr`, self-check text, section 5 "Estimated 2026 dollars" (`#y2026`) with factors, formulas, per-tract growth, results, outer-suburbs explanation and limits; section 7 findings on 2026; limitation bullet; references to ACS 2025, BLS CPI, EIA, Fed G.19 and NTD 2025 |

## Code at removal

### `src/model.ts`

```ts
// T = cars × $/car + miles × $/mile + trips × $/trip.
// incF: dollars per LAI dollar of income, so the car-cost group is chosen on LAI-dollar income.
export function compute(s: Sliders, binCost: BinCost, incF = 1): Costs {
  const c = binCost[binOf(s.inc / incF)];
  // …
}

// Estimated 2026 prices relative to LAI's dollars. Sources and arithmetic: methodology.html#y2026.
export const TO_2026 = {
  inc: 1.569, // ACS metro median household income, 2012-16 5-yr -> 2025 1-yr, × Boston CPI-U 2025 -> 2026
  rent: 1.807, // ACS metro median gross rent, same years, × Boston CPI rent of primary residence
  own: 1.451, // ACS metro median owner costs for homes with a mortgage (LAI's owner input), same years, × Boston CPI-U
  vehicle: 1.243, // CPI new and used motor vehicles, 2016 -> 2026
  finance: 2.223, // vehicle factor × 60-month new-car loan rate, 4.14% -> 7.40%
  insurance: 1.795, // CPI motor vehicle insurance, 2016 -> 2026
  gas: 3.817, // EIA New England regular gasoline, $/gallon, Jan-Oct 2026
  maint: 1.716, // CPI motor vehicle maintenance and repair, 2014 -> 2026
  fare: 1.071, // NTD Boston-area fares per unlinked trip, 2015 -> 2025
};

// LAI methodology Table 13, per car per year by car-cost group: service flow (depreciation), finance, fixed ownership.
const CAR = [
  [2396, 73, 657.3],
  [2478, 133, 732],
  [2586, 182, 755.6],
  [2727, 211, 758.6],
  [3139, 201, 836.6],
];
const MPG = 21.6,
  LAI_GAS = 3.745; // LAI's per-mile fuel cost: 2014 Boston-region gas price ÷ national mpg

// Tracts with every dollar value restated by factors f; cars, miles and trips are unchanged.
// k (optional, from fetch_housing.ts): geoid -> [renter, owner] multipliers on f.rent and f.own for that tract.
export function convert(features: Feature<Tract>[], f: typeof TO_2026, k: Record<string, [number, number]> = {}) {
  const car = CAR.map(([sf, fin, fix]) => (sf * f.vehicle + fin * f.finance + fix * f.insurance) / (sf + fin + fix));
  return features.map(({ type, geometry, properties: p }) => {
    const [kr, ko] = k[p.geoid] ?? [1, 1];
    return {
      type,
      geometry,
      properties: {
        ...p,
        mhi: p.mhi && p.mhi * f.inc,
        med: p.med.map((v, j) => v && v * [f.rent * kr, f.own * ko, p.rent * f.rent * kr + (1 - p.rent) * f.own * ko][j]),
        p: p.p.map((row, i) => {
          const r = row.slice(),
            renter = p.rent * p.hr[i]; // LAI's H = renter share × renter H + owner share × owner H
          r[R.INC] *= f.inc;
          r[R.HMO] = renter * f.rent * kr + (row[R.HMO] - renter) * f.own * ko;
          r[R.CAUTO] *= car[row[R.BIN] - 1];
          // Per mile = fuel + upkeep: reprice fuel at the new gas price, inflate the rest.
          if (row[R.VMT] > 0) r[R.CVMT] = row[R.VMT] * (f.gas / MPG + (row[R.CVMT] / row[R.VMT] - LAI_GAS / MPG) * f.maint);
          r[R.CTRANSIT] *= f.fare;
          return r;
        }),
      },
    };
  });
}
```

### `src/main.ts` (wiring)

```ts
const boston = data.features.filter(f => f.properties.region === BOSTON);
const lai: Record<string, Feature<Tract>[]> = { 2016: data.features, 2026: convert(boston, TO_2026, housing.residents) };

function setYear(mode: string) {
  year = mode;
  for (const i of $("year").querySelectorAll("input")) i.disabled = region !== BOSTON && i.value !== "2016";
  const tracts = lai[mode].filter(f => region === "all" || f.properties.region === region);
  features = unit === "town" ? townsOf(tracts, shapes.features) : tracts;
  incF = mode === "2016" ? 1 : TO_2026.inc;
  yrTag = mode === "2016" ? "" : " · est. 2026 $";
  for (const f of features) byId.set(f.properties.geoid, f);
  costs = { binCost: deriveCosts(lai[mode]).binCost, tripCost: deriveCosts(tracts).tripCost };
  hhLabels();
}
```

### `scripts/fetch_lai.ts` (extra fields and check)

```ts
// FIELDS also had: "pct_renters", ...HH.flatMap(n => [`hh${n}_model_h_cost_owners`, `hh${n}_model_h_cost_renters`])
const r = a.pct_renters / 100;
const hr = HH.map(n => num(`hh${n}_model_h_cost_renters`));
// Combined H is exactly the renter-share-weighted mean of renter and owner H; the 2026 conversion relies on it.
for (const n of HH) {
  const h = r * hr[n - 1] + (1 - r) * num(`hh${n}_model_h_cost_owners`);
  if (Math.abs(h - num(`hh${n}_model_h_cost`)) >= 1) throw new Error(`H != renter/owner mix: ${a.GEOID} hh${n}`);
}
// properties: rent: round4(r), hr: hr.map(round4)
```

### `scripts/fetch_housing.ts`

```ts
/**
 * Per-tract housing factors for the 2026 conversion. Writes data/housing_2026.json: `bun scripts/fetch_housing.ts`.
 *
 * residents[geoid] = [rent, own]: how much faster (>1) or slower (<1) the tract's ACS median gross rent and
 *   with-mortgage owner costs grew than the metro's, from LAI's own 2012–16 tract inputs to ACS 2020–24.
 *   model.ts multiplies the metro-wide TO_2026 rent and own factors by it.
 *
 * Geography: LAI uses 2010 tracts; ACS 2020–24 uses 2020 ones, mapped to 2010 tracts by land-area share × housing units.
 */
import { BOSTON } from "../src/model.ts";
import { AREA, DATA, LAYER, arcgis, round4 } from "./lib.ts";

const OUT = DATA("housing_2026.json");
const ACS = (t: string) =>
  `https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-${t}.dat`;
const REL = "https://www2.census.gov/geo/docs/maps-data/data/rel2020";
const METRO_2016 = { rent: 1274, own: 2256 }; // ACS 2012–16 metro medians (B25064, B25088_002)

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
  new Map([...m].filter(([g]) => g.startsWith("1400000US")).map(([g, r]) => [g.slice(9), r[col]]));
const hu = val(b25001, "B25001_E001");

/** Mean over the 2020 tracts overlapping each target, weighted by w; targets with no data are left out. */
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

const metro = b25064.get("310M700US14460")!,
  metroOwn = b25088.get("310M700US14460")!;
const metroRent = metro.B25064_E001! / METRO_2016.rent,
  metroOwnG = metroOwn.B25088_E002! / METRO_2016.own;
const rent24 = to2010(val(b25064, "B25064_E001")),
  own24 = to2010(val(b25088, "B25088_E002"));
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
```

## References used

- U.S. Census Bureau, American Community Survey tables B19013, B25064, B25088 (Boston–Cambridge–Newton
  metro, 2012–16 5-year and 2025 1-year) and 2020–24 5-year tract tables B25064, B25088, B25001;
  2020–2010 tract relationship file. Zotero: census2026acs.
- U.S. BLS, CPI Boston–Cambridge–Newton (CUURS11ASA0, CUURS11ASEHA) and U.S. CPI-U (CUUR0000SETA,
  CUUR0000SETE, CUUR0000SETD), through October 2026. Zotero: bls2026boston, bls2026cpi.
- U.S. EIA, New England regular gasoline retail prices, monthly. Zotero: eia2026gas.
- Federal Reserve G.19 Consumer Credit, 60-month new-car loan rate (FRED RIFLPBCIANM60NM). Zotero: frb2026g19.
- FTA, NTD time series 2.1, fares and unlinked passenger trips by mode. Zotero: fta2026ntd.
