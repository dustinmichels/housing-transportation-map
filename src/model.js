// LAI v3 cost model, reconstructed from the per-tract outputs written by fetch_lai.ts.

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

export const COUNTY = {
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
export const REGIONS = [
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
export const METRICS = {
  ht: { label: "H+T", long: "Housing + transportation, % of income", fmt: v => v.toFixed(0) + "%", show: ["inc", "h", "t", "pct"] },
  h: { label: "Housing", long: "Housing, % of income", fmt: v => v.toFixed(0) + "%", show: ["inc", "h", "pct"] },
  t: { label: "Transportation", long: "Transportation, % of income", fmt: v => v.toFixed(0) + "%", show: ["inc", "t", "pct"] },
  mhi: {
    label: "Income",
    long: "Tract median household income (ACS; same for every household type)",
    fmt: v => "$" + Math.round(v / 1000) + "k",
    show: [],
  },
  autos: { label: "Cars", long: "Cars per household", fmt: v => v.toFixed(2), show: ["inc", "t"] },
  vmt: { label: "Miles driven", long: "Miles driven per household, per year", fmt: v => (v / 1000).toFixed(1) + "k", show: ["inc", "t"] },
};

// LAI v3 auto-cost income groups: <$20k, 20-40k, 40-60k, 60-100k, $100k+ (methodology Table 13), stated in
// 2010 dollars, so deflate income before binning. Every published income_bin statewide is reproduced by any
// deflator in (1.0996, 1.1178]; 1.1 is about CPI-U 2010 -> 2016. (Boston rows alone also fit LAI's 1.0576514.)
const BIN_EDGES = [20000, 40000, 60000, 100000];
export const binOf = inc => 1 + BIN_EDGES.filter(e => inc / 1.1 >= e).length;

const median = xs => {
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export function baseline(row) {
  const t = row[R.CAUTO] + row[R.CVMT] + row[R.CTRANSIT];
  return { inc: row[R.INC], h: row[R.HMO] * 12, t, autos: row[R.AUTOS], vmt: row[R.VMT] };
}

// Value of a map metric for tract properties `props` and profile index `i`; null when the tract has no data.
export function metricValue(props, i, key) {
  if (key === "mhi") return props.mhi > 0 ? props.mhi : null;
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
  }
}

// Per-car and per-mile costs are set by LAI's income bin (constant across tracts); read them from the data.
// tripCost[profile] is the median $/trip, used for tracts with zero modeled transit trips.
export function deriveCosts(features) {
  const byBin = {};
  for (const f of features)
    for (const row of f.properties.p) {
      if (row[R.AUTOS] > 0 && row[R.VMT] > 0) (byBin[row[R.BIN]] ??= []).push(row);
    }
  const binCost = {};
  for (const [bin, rows] of Object.entries(byBin)) {
    binCost[bin] = { auto: median(rows.map(r => r[R.CAUTO] / r[R.AUTOS])), mile: median(rows.map(r => r[R.CVMT] / r[R.VMT])) };
  }
  const perTrip = r => r[R.CTRANSIT] / r[R.TRIPS];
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

// s: { inc, hmo, autos, vmt, trips, tripCost }; T = cars × $/car + miles × $/mile + trips × $/trip.
// incF: dollars per LAI dollar of income, so the car-cost group is chosen on LAI-dollar income.
export function compute(s, binCost, incF = 1) {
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
export function convert(features, f, k = {}) {
  const car = CAR.map(([sf, fin, fix]) => (sf * f.vehicle + fin * f.finance + fix * f.insurance) / (sf + fin + fix));
  return features.map(({ type, geometry, properties: p }) => ({
    type,
    geometry,
    properties: {
      ...p,
      mhi: p.mhi && p.mhi * f.inc,
      p: p.p.map((row, i) => {
        const r = row.slice(),
          renter = p.rent * p.hr[i]; // LAI's H = renter share × renter H + owner share × owner H
        const [kr, ko] = k[p.geoid] ?? [1, 1];
        r[R.INC] *= f.inc;
        r[R.HMO] = renter * f.rent * kr + (row[R.HMO] - renter) * f.own * ko;
        r[R.CAUTO] *= car[row[R.BIN] - 1];
        // Per mile = fuel + upkeep: reprice fuel at the new gas price, inflate the rest.
        if (row[R.VMT] > 0) r[R.CVMT] = row[R.VMT] * (f.gas / MPG + (row[R.CVMT] / row[R.VMT] - LAI_GAS / MPG) * f.maint);
        r[R.CTRANSIT] *= f.fare;
        return r;
      }),
    },
  }));
}
