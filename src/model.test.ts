import { expect, test } from "bun:test";
import type { Feature, TownShape, Tract } from "../scripts/lib.ts";
import { BOSTON, type Place, R, TO_2026, binOf, compute, convert, deriveCosts, townsOf } from "./model.ts";

const features: Feature<Tract>[] = (await Bun.file(`${import.meta.dir}/../data/lai_tracts.geojson`).json()).features;
const shapes: Feature<TownShape>[] = (await Bun.file(`${import.meta.dir}/../data/towns.geojson`).json()).features;
const rows = features.flatMap(f => f.properties.p);

// Largest gap between the slider formula and each row's published (or converted) T.
function worstT(fs: Feature<Place>[], incF = 1) {
  const { binCost } = deriveCosts(fs);
  let worst = 0;
  for (const row of fs.flatMap(f => f.properties.p)) {
    const s = {
      inc: row[R.INC],
      hmo: row[R.HMO],
      autos: row[R.AUTOS],
      vmt: row[R.VMT],
      trips: row[R.TRIPS],
      tripCost: row[R.TRIPS] > 0 ? row[R.CTRANSIT] / row[R.TRIPS] : 0,
    };
    worst = Math.max(worst, Math.abs(compute(s, binCost, incF).t - (row[R.CAUTO] + row[R.CVMT] + row[R.CTRANSIT])));
  }
  return worst;
}

test("income binning reproduces LAI's published income_bin", () => {
  for (const row of rows) expect(binOf(row[R.INC])).toBe(row[R.BIN]);
});

test("slider cost formula reproduces LAI's T at model values", () => {
  expect(worstT(features)).toBeLessThan(25);
});

test("town view: every tract belongs to a drawn town, and the slider formula reproduces each town's T", () => {
  const towns = townsOf(features, shapes);
  expect(towns.reduce((a, t) => a + t.properties.tracts, 0)).toBe(features.length);
  // Averaging is only valid if income and income group are the same across a town's tracts.
  for (const t of towns) {
    const ts = features.filter(f => f.properties.town === t.properties.town);
    for (const f of ts) t.properties.p.forEach((row, i) => expect(f.properties.p[i][R.BIN]).toBe(row[R.BIN]));
    for (const row of t.properties.p) expect(binOf(row[R.INC])).toBe(row[R.BIN]);
  }
  expect(worstT(towns)).toBeLessThan(25);
});

test("each view's unit costs cover all five income groups, so any slider income has a car cost", () => {
  const boston = features.filter(f => f.properties.region === BOSTON);
  for (const fs of [features, convert(boston, TO_2026)]) expect(Object.keys(deriveCosts(fs).binCost)).toEqual(["1", "2", "3", "4", "5"]);
});

test("2026 conversion with unit factors and LAI's gas price changes nothing", () => {
  const one = { inc: 1, rent: 1, own: 1, vehicle: 1, finance: 1, insurance: 1, gas: 3.745, maint: 1, fare: 1 };
  const same = convert(features, one).flatMap(f => f.properties.p);
  same.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(rows[i][j], 6)));
});

test("2026 conversion: renter and owner housing inflate separately", () => {
  const conv = convert(features, { ...TO_2026, rent: 2, own: 1 });
  features.forEach((f, k) =>
    f.properties.p.forEach((row, i) => {
      const extra = f.properties.rent * f.properties.hr[i]; // renter part doubles, owner part stays
      expect(conv[k].properties.p[i][R.HMO]).toBeCloseTo(row[R.HMO] + extra, 6);
    }),
  );
});

test("per-tract housing factors scale only that tract's renter and owner parts", () => {
  const g = features[0].properties.geoid;
  const conv = convert(features, { ...TO_2026, rent: 2, own: 1 }, { [g]: [3, 5] });
  features.forEach((f, k) =>
    f.properties.p.forEach((row, i) => {
      const renter = f.properties.rent * f.properties.hr[i];
      const want = k === 0 ? renter * 6 + (row[R.HMO] - renter) * 5 : row[R.HMO] + renter;
      expect(conv[k].properties.p[i][R.HMO]).toBeCloseTo(want, 6);
    }),
  );
});

test("housing_2026.json has positive factors for every Boston-region tract", async () => {
  const h = await Bun.file(`${import.meta.dir}/../data/housing_2026.json`).json();
  for (const f of features.filter(f => f.properties.region === BOSTON))
    for (const v of h.residents[f.properties.geoid]) expect(v).toBeGreaterThan(0);
});

test("slider formula reproduces converted T when income is binned in LAI dollars", () => {
  expect(worstT(convert(features, TO_2026), TO_2026.inc)).toBeLessThan(25);
});

test("ACS medians match LAI's own rent and owner-cost inputs, and B25105, for a known tract", () => {
  expect(features.find(f => f.properties.geoid === "25001010100")!.properties.med).toEqual([1064, 2659, 1194]);
});

test("2026 conversion scales rent and owner medians by the tract's own factors", () => {
  const g = features[0].properties.geoid;
  const conv = convert(features, { ...TO_2026, rent: 2, own: 3 }, { [g]: [5, 7] });
  features.forEach((f, k) => {
    const [rent, own] = f.properties.med,
      [kr, ko] = k === 0 ? [5, 7] : [1, 1];
    if (rent) expect(conv[k].properties.med[0]).toBeCloseTo(rent * 2 * kr, 6);
    if (own) expect(conv[k].properties.med[1]).toBeCloseTo(own * 3 * ko, 6);
  });
});

test("town medians lie within their tracts' range", () => {
  for (const t of townsOf(features, shapes)) {
    const ts = features.filter(f => f.properties.town === t.properties.town);
    t.properties.med.forEach((v, j) => {
      const xs = ts.map(f => f.properties.med[j]).filter((x): x is number => x !== null && x > 0);
      if (!xs.length) return expect(v).toBeNull();
      expect(v).toBeGreaterThanOrEqual(Math.min(...xs) - 1e-6);
      expect(v).toBeLessThanOrEqual(Math.max(...xs) + 1e-6);
    });
  }
});
