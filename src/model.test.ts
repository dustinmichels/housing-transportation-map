import { expect, test } from "bun:test";
import type { Feature, TownShape, Tract } from "../scripts/lib.ts";
import { type Place, R, binOf, compute, deriveCosts, townsOf } from "./model.ts";

const features: Feature<Tract>[] = (await Bun.file(`${import.meta.dir}/../data/lai_tracts.geojson`).json()).features;
const shapes: Feature<TownShape>[] = (await Bun.file(`${import.meta.dir}/../data/towns.geojson`).json()).features;
const rows = features.flatMap(f => f.properties.p);

// Largest gap between the slider formula and each row's published T.
function worstT(fs: Feature<Place>[]) {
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
    worst = Math.max(worst, Math.abs(compute(s, binCost).t - (row[R.CAUTO] + row[R.CVMT] + row[R.CTRANSIT])));
  }
  return worst;
}

test("income binning reproduces LAI's published income_bin", () => {
  for (const row of rows) expect(binOf(row[R.INC])).toBe(row[R.BIN]);
});

test("slider cost formula reproduces LAI's T at model values", () => {
  expect(worstT(features)).toBeLessThan(25);
});

// A town's own tracts, or the one tract it shares.
const tractsOf = (t: Feature<Place & { shares?: string }>) =>
  features.filter(f => (t.properties.shares ? f.properties.geoid === t.properties.shares : f.properties.town === t.properties.town));

test("town view: every tract belongs to a drawn town, every town is drawn, and the slider formula reproduces each town's T", () => {
  const towns = townsOf(features, shapes);
  expect(towns.reduce((a, t) => a + t.properties.tracts, 0)).toBe(features.length);
  expect(towns.length).toBe(shapes.length);
  // Averaging is only valid if income and income group are the same across a town's tracts.
  for (const t of towns) {
    const ts = tractsOf(t);
    for (const f of ts) t.properties.p.forEach((row, i) => expect(f.properties.p[i][R.BIN]).toBe(row[R.BIN]));
    for (const row of t.properties.p) expect(binOf(row[R.INC])).toBe(row[R.BIN]);
  }
  expect(worstT(towns)).toBeLessThan(25);
});

test("unit costs cover all five income groups, so any slider income has a car cost", () => {
  expect(Object.keys(deriveCosts(features).binCost)).toEqual(["1", "2", "3", "4", "5"]);
});

test("ACS medians match LAI's own rent and owner-cost inputs, and B25105, for a known tract", () => {
  expect(features.find(f => f.properties.geoid === "25001010100")!.properties.med).toEqual([1064, 2659, 1194]);
});

test("town medians lie within their tracts' range", () => {
  for (const t of townsOf(features, shapes)) {
    const ts = tractsOf(t);
    t.properties.med.forEach((v, j) => {
      const xs = ts.map(f => f.properties.med[j]).filter((x): x is number => x !== null && x > 0);
      if (!xs.length) return expect(v).toBeNull();
      expect(v).toBeGreaterThanOrEqual(Math.min(...xs) - 1e-6);
      expect(v).toBeLessThanOrEqual(Math.max(...xs) + 1e-6);
    });
  }
});
