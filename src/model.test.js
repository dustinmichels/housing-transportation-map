import { expect, test } from "bun:test";
import { BOSTON, R, TO_2026, binOf, compute, convert, deriveCosts } from "./model.js";

const { features } = await Bun.file(`${import.meta.dir}/../data/lai_tracts.geojson`).json();
const rows = features.flatMap(f => f.properties.p);

// Largest gap between the slider formula and each row's published (or converted) T.
function worstT(fs, incF = 1) {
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

test("housing_2026.json has positive factors for every Boston-region tract in both views", async () => {
  const h = await Bun.file(`${import.meta.dir}/../data/housing_2026.json`).json();
  for (const view of [h.residents, h.market])
    for (const f of features.filter(f => f.properties.region === BOSTON)) {
      for (const v of view[f.properties.geoid]) expect(v).toBeGreaterThan(0);
    }
});

test("slider formula reproduces converted T when income is binned in LAI dollars", () => {
  expect(worstT(convert(features, TO_2026), TO_2026.inc)).toBeLessThan(25);
});
