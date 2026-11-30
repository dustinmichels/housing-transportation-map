// LAI v3 cost model, reconstructed from the per-tract outputs written by fetch_lai.py.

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

export const COUNTY = { "009": "Essex", "017": "Middlesex", "021": "Norfolk", "023": "Plymouth", "025": "Suffolk" };

// Row layout written by fetch_lai.py.
export const R = { INC: 0, HMO: 1, AUTOS: 2, VMT: 3, TRIPS: 4, CAUTO: 5, CVMT: 6, CTRANSIT: 7, BIN: 8 };

export const METRICS = {
  ht: { label: "H+T", long: "Housing + transportation, % of income", fmt: v => v.toFixed(0) + "%" },
  h: { label: "Housing", long: "Housing, % of income", fmt: v => v.toFixed(0) + "%" },
  t: { label: "Transportation", long: "Transportation, % of income", fmt: v => v.toFixed(0) + "%" },
  autos: { label: "Cars", long: "Cars per household", fmt: v => v.toFixed(2) },
  vmt: { label: "Miles driven", long: "Miles driven per household, per year", fmt: v => (v / 1000).toFixed(1) + "k" },
};

// LAI v3 auto-cost income groups: <$20k, 20-40k, 40-60k, 60-100k, $100k+ (methodology Table 13), stated in
// pre-2016 dollars; LAI inflates costs by 1.0576514 to 2016, so deflate income before binning. This
// reproduces every profile's published income_bin (e.g. $105,042 -> group 4).
const BIN_EDGES = [20000, 40000, 60000, 100000];
export const binOf = inc => 1 + BIN_EDGES.filter(e => inc / 1.0576514 >= e).length;

const median = xs => { const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

export function baseline(row) {
  const t = row[R.CAUTO] + row[R.CVMT] + row[R.CTRANSIT];
  return { inc: row[R.INC], h: row[R.HMO] * 12, t, autos: row[R.AUTOS], vmt: row[R.VMT] };
}

export function metricValue(row, key) {
  const b = baseline(row);
  switch (key) {
    case "ht": return (b.h + b.t) / b.inc * 100;
    case "t": return b.t / b.inc * 100;
    case "h": return b.h / b.inc * 100;
    case "autos": return b.autos;
    case "vmt": return b.vmt;
  }
}

// Per-car and per-mile costs are set by LAI's income bin (constant across tracts); read them from the data.
// tripCost[profile] is the median $/trip, used for tracts with zero modeled transit trips.
export function deriveCosts(features) {
  const byBin = {};
  for (const f of features) for (const row of f.properties.p) {
    if (row[R.AUTOS] > 0 && row[R.VMT] > 0) (byBin[row[R.BIN]] ??= []).push(row);
  }
  const binCost = {};
  for (const [bin, rows] of Object.entries(byBin)) {
    binCost[bin] = { auto: median(rows.map(r => r[R.CAUTO] / r[R.AUTOS])), mile: median(rows.map(r => r[R.CVMT] / r[R.VMT])) };
  }
  const perTrip = r => r[R.CTRANSIT] / r[R.TRIPS];
  const allTrips = features.flatMap(f => f.properties.p.filter(r => r[R.TRIPS] > 0).map(perTrip));
  const tripCost = PROFILES.map((_, i) => {
    const xs = features.map(f => f.properties.p[i]).filter(r => r[R.TRIPS] > 0).map(perTrip);
    return median(xs.length ? xs : allTrips);
  });
  return { binCost, tripCost };
}

// s: { inc, hmo, autos, vmt, trips, tripCost }; T = cars × $/car + miles × $/mile + trips × $/trip.
export function compute(s, binCost) {
  const c = binCost[binOf(s.inc)];
  const own = s.autos * c.auto, drive = s.vmt * c.mile, transit = s.trips * s.tripCost;
  const h = s.hmo * 12;
  return { c, own, drive, transit, h, t: own + drive + transit, inc: s.inc };
}
