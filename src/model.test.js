import { expect, test } from "bun:test";
import { R, binOf, compute, deriveCosts } from "./model.js";

const { features } = await Bun.file(`${import.meta.dir}/../data/boston_lai_tracts.geojson`).json();
const rows = features.flatMap(f => f.properties.p);

test("income binning reproduces LAI's published income_bin", () => {
  for (const row of rows) expect(binOf(row[R.INC])).toBe(row[R.BIN]);
});

test("slider cost formula reproduces LAI's T at model values", () => {
  const { binCost } = deriveCosts(features);
  let worst = 0;
  for (const row of rows) {
    const s = { inc: row[R.INC], hmo: row[R.HMO], autos: row[R.AUTOS], vmt: row[R.VMT], trips: row[R.TRIPS],
                tripCost: row[R.TRIPS] > 0 ? row[R.CTRANSIT] / row[R.TRIPS] : 0 };
    worst = Math.max(worst, Math.abs(compute(s, binCost).t - (row[R.CAUTO] + row[R.CVMT] + row[R.CTRANSIT])));
  }
  expect(worst).toBeLessThan(25);
});
