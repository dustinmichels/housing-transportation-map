// LAI v3 cost model, reconstructed from the per-tract outputs written by fetch_lai.ts.
import type { Feature, TownShape, Tract } from "../scripts/lib.ts";

/** Properties shared by tract and town features: what the map and cost model read. */
export type Place = Omit<Tract, "hh" | "rent" | "hr">;
export type BinCost = Record<string, { auto: number; mile: number }>;
type Metric = { label: string; long: string; fmt: (v: number) => string; show: string[]; acs?: boolean; med?: number };

// LAI v3 household profiles hh1..hh8 (HUD/DOT Location Affordability Index v3 documentation).
export const PROFILES = [
  { name: "Median-income family", detail: "100% AMI · 4 people · 2 commuters" },
  { name: "Very low-income individual", detail: "Poverty line · 1 person · 1 commuter" },
  { name: "Working individual", detail: "50% AMI · 1 person · 1 commuter" },
  { name: "Single professional", detail: "135% AMI · 1 person · 1 commuter" },
  { name: "Retired couple", detail: "80% AMI · 2 people · no commuters" },
  { name: "Single-parent family", detail: "50% AMI · 3 people · 1 commuter" },
  { name: "Moderate-income family", detail: "80% AMI · 3 people · 1 commuter" },
  { name: "Dual-professional family", detail: "150% AMI · 4 people · 2 commuters" },
];

export const COUNTY: Record<string, string> = {
  "001": "Barnstable",
  "003": "Berkshire",
  "005": "Bristol",
  "007": "Dukes",
  "009": "Essex",
  "011": "Franklin",
  "013": "Hampden",
  "015": "Hampshire",
  "017": "Middlesex",
  "019": "Nantucket",
  "021": "Norfolk",
  "023": "Plymouth",
  "025": "Suffolk",
  "027": "Worcester",
};

// LAI regions (tract `region`, LAI's area_stfid: CBSA code, or county code for Nantucket), in menu order.
// Household profile incomes are set per region. Only Boston has 2026 factors (TO_2026, fetch_housing.ts).
export const BOSTON = 14460;
export const REGIONS: [number, string][] = [
  [BOSTON, "Greater Boston"],
  [49340, "Worcester"],
  [39300, "Bristol Co. (Providence metro)"],
  [44140, "Springfield"],
  [12700, "Cape Cod"],
  [38340, "Berkshires"],
  [24640, "Franklin Co."],
  [47240, "Martha's Vineyard"],
  [25019, "Nantucket"],
];

// Row layout written by fetch_lai.ts.
export const R = { INC: 0, HMO: 1, AUTOS: 2, VMT: 3, TRIPS: 4, CAUTO: 5, CVMT: 6, CTRANSIT: 7, BIN: 8 };

// show: which detail-panel parts each metric needs: inc(ome), h(ousing), t(ransportation), pct (share of income).
// Income stays with T metrics because it sets the per-car and per-mile cost bins.
// acs: an observed tract value, the same for every household type. med: index into the tract's `med` (fetch_lai.ts).
const kusd = (v: number) => (v / 1000).toFixed(2) + "k"; // legend titles say $/month; "$" makes ticks overlap
export const METRICS: Record<string, Metric> = {
  ht: { label: "H+T", long: "Housing + transportation, % of income", fmt: v => v.toFixed(0) + "%", show: ["inc", "h", "t", "pct"] },
  h: { label: "Housing", long: "Housing, % of income", fmt: v => v.toFixed(0) + "%", show: ["inc", "h", "pct"] },
  t: { label: "Transportation", long: "Transportation, % of income", fmt: v => v.toFixed(0) + "%", show: ["inc", "t", "pct"] },
  mhi: {
    label: "Income",
    long: "Median household income (ACS 2012–16 5-year; same for every household type)",
    fmt: v => "$" + Math.round(v / 1000) + "k",
    show: [],
    acs: true,
  },
  autos: { label: "Cars", long: "Cars per household", fmt: v => v.toFixed(2), show: ["inc", "t"] },
  vmt: { label: "Miles driven", long: "Miles driven per household, per year", fmt: v => (v / 1000).toFixed(1) + "k", show: ["inc", "t"] },
  medRent: { label: "Median rent", long: "Median gross rent, $/month (ACS 2012–16 5-year)", fmt: kusd, show: [], acs: true, med: 0 },
  medOwn: {
    label: "Median owner cost (with mortgage)",
    long: "Median monthly owner costs, homes with a mortgage, $/month (ACS 2012–16 5-year)",
    fmt: kusd,
    show: [],
    acs: true,
    med: 1,
  },
  medAll: {
    label: "Median housing cost (all homes)",
    long: "Median monthly housing costs, renters and owners, $/month (ACS 2012–16 5-year)",
    fmt: kusd,
    show: [],
    acs: true,
    med: 2,
  },
};

// LAI v3 auto-cost income groups: <$20k, 20-40k, 40-60k, 60-100k, $100k+ (methodology Table 13), stated in
// 2010 dollars, so deflate income before binning. Every published income_bin statewide is reproduced by any
// deflator in (1.0996, 1.1178]; 1.1 is about CPI-U 2010 -> 2016. (Boston rows alone also fit LAI's 1.0576514.)
const BIN_EDGES = [20000, 40000, 60000, 100000];
export const binOf = (inc: number) => 1 + BIN_EDGES.filter(e => inc / 1.1 >= e).length;

const median = (xs: number[]) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export type Baseline = { inc: number; h: number; t: number; autos: number; vmt: number };
export function baseline(row: number[]): Baseline {
  const t = row[R.CAUTO] + row[R.CVMT] + row[R.CTRANSIT];
  return { inc: row[R.INC], h: row[R.HMO] * 12, t, autos: row[R.AUTOS], vmt: row[R.VMT] };
}

// Value of a map metric for tract properties `props` and profile index `i`; null when the tract has no data.
export function metricValue(props: Place, i: number, key: string): number | null {
  if (key === "mhi") return (props.mhi ?? 0) > 0 ? props.mhi : null;
  const j = METRICS[key].med;
  if (j !== undefined) return (props.med[j] ?? 0) > 0 ? props.med[j] : null;
  const b = baseline(props.p[i]);
  switch (key) {
    case "ht":
      return ((b.h + b.t) / b.inc) * 100;
    case "t":
      return (b.t / b.inc) * 100;
    case "h":
      return (b.h / b.inc) * 100;
    case "autos":
      return b.autos;
    case "vmt":
      return b.vmt;
    default:
      return null;
  }
}

// Town features from tract features (fetch_lai.ts) and town shapes (fetch_towns.ts): each profile row is the
// household-weighted mean of the town's tract rows. Every column is per household, so town totals hold: the
// panel's $/trip, CTRANSIT / TRIPS, is the town's transit dollars over its trips. INC and BIN are set
// region-wide and a town lies in one region. `mhi` and `med` average tract medians, so they are not true town medians.
export function townsOf(tracts: Feature<Tract>[], shapes: Feature<TownShape>[]) {
  const byTown = Map.groupBy(tracts, f => f.properties.town);
  return shapes.flatMap<Feature<Place & { tracts: number }>>(({ geometry, properties: { name, county, region } }) => {
    const ts = byTown.get(name);
    if (!ts) return [];
    const mean = (val: (f: Feature<Tract>) => number, fs = ts) =>
      fs.reduce((a, f) => a + f.properties.hh * val(f), 0) / fs.reduce((a, f) => a + f.properties.hh, 0);
    const withMhi = ts.filter(f => (f.properties.mhi ?? 0) > 0);
    return {
      type: "Feature",
      geometry,
      properties: {
        geoid: name,
        town: name,
        county,
        region,
        tracts: ts.length,
        mhi: withMhi.length ? mean(f => f.properties.mhi!, withMhi) : null,
        // Each median weighted by the households it describes: renters, owners, all.
        med: ([f => f.properties.rent, f => 1 - f.properties.rent, () => 1] satisfies ((f: Feature<Tract>) => number)[]).map((w, j) => {
          const fs = ts.filter(f => (f.properties.med[j] ?? 0) > 0);
          const sum = (val: (f: Feature<Tract>) => number) => fs.reduce((a, f) => a + f.properties.hh * w(f) * val(f), 0);
          const n = sum(() => 1);
          return n > 0 ? sum(f => f.properties.med[j]!) / n : null;
        }),
        p: ts[0].properties.p.map((row, i) => row.map((v, c) => (c === R.BIN ? v : mean(f => f.properties.p[i][c])))),
      },
    };
  });
}

// Per-car and per-mile costs are set by LAI's income bin (constant across tracts); read them from the data.
// tripCost[profile] is the median $/trip, used for tracts with zero modeled transit trips.
export function deriveCosts(features: Feature<Place>[]) {
  const byBin: Record<string, number[][]> = {};
  for (const f of features)
    for (const row of f.properties.p) {
      if (row[R.AUTOS] > 0 && row[R.VMT] > 0) (byBin[row[R.BIN]] ??= []).push(row);
    }
  const binCost: BinCost = {};
  for (const [bin, rows] of Object.entries(byBin)) {
    binCost[bin] = { auto: median(rows.map(r => r[R.CAUTO] / r[R.AUTOS])), mile: median(rows.map(r => r[R.CVMT] / r[R.VMT])) };
  }
  const perTrip = (r: number[]) => r[R.CTRANSIT] / r[R.TRIPS];
  const allTrips = features.flatMap(f => f.properties.p.filter(r => r[R.TRIPS] > 0).map(perTrip));
  const tripCost = PROFILES.map((_, i) => {
    const xs = features
      .map(f => f.properties.p[i])
      .filter(r => r[R.TRIPS] > 0)
      .map(perTrip);
    return median(xs.length ? xs : allTrips);
  });
  return { binCost, tripCost };
}

// T = cars × $/car + miles × $/mile + trips × $/trip.
// incF: dollars per LAI dollar of income, so the car-cost group is chosen on LAI-dollar income.
type Sliders = { inc: number; hmo: number; autos: number; vmt: number; trips: number; tripCost: number };
export type Costs = { c: BinCost[string]; own: number; drive: number; transit: number; h: number; t: number; inc: number };
export function compute(s: Sliders, binCost: BinCost, incF = 1): Costs {
  const c = binCost[binOf(s.inc / incF)];
  const own = s.autos * c.auto,
    drive = s.vmt * c.mile,
    transit = s.trips * s.tripCost;
  const h = s.hmo * 12;
  return { c, own, drive, transit, h, t: own + drive + transit, inc: s.inc };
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
        // shortcut: the all-homes median grows by the renter-share mix of the rent and owner factors, not its own
        // ACS growth; fetch its 2020–24 tract change in fetch_housing.ts if that gap matters.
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
