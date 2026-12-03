// CNT H+T Index view: config and data. Map and panel: CntView.vue.
import type { CntArea } from "../scripts/lib.ts";
import { type Collection, getJson } from "./data.ts";
import type { Metric, ViewConfig } from "./state.ts";

export type Key = Exclude<keyof CntArea, "geoid" | "region" | "name" | "hh">;
const pct = (v: number) => v.toFixed(0) + "%";
const kusd = (v: number) => "$" + (v / 1000).toFixed(1) + "k";
// Keys are the URL's ?metric=; where LAI has the same measure they use LAI's key (model.ts), so it carries across
// the tabs. `prop`: the CntArea field, when it differs from the key. Non-`area` fields hold one value per PROFILES entry.
export const METRICS: Record<string, Metric & { prop?: Key }> = {
  ht: { label: "H+T", long: "Housing + transportation, % of income", fmt: pct },
  h: { label: "Housing", long: "Housing, % of income", fmt: pct },
  t: { label: "Transportation", long: "Transportation, % of income", fmt: pct },
  tcost: { label: "Transportation $", long: "Transportation cost, $/year", fmt: kusd },
  autos: { label: "Cars", long: "Cars per household", fmt: v => v.toFixed(2) },
  vmt: { label: "Miles driven", long: "Miles driven per household, per year", fmt: v => (v / 1000).toFixed(1) + "k" },
  transit: { label: "Transit commuters", long: "Commuters taking transit, %", fmt: pct },
  medAll: {
    label: "Housing $",
    long: "Housing cost: owner (with mortgage) and renter medians, weighted by tenure, $/month",
    fmt: kusd,
    area: true,
    prop: "hcost",
  },
  medRent: { label: "Rent", long: "Median gross rent, $/month (ACS)", fmt: kusd, area: true, prop: "rent" },
  medOwn: { label: "Owner costs", long: "Median owner costs, owners with a mortgage, $/month (ACS)", fmt: kusd, area: true, prop: "smoc" },
  co2: { label: "Driving CO₂", long: "CO₂ from household driving, tonnes/year", fmt: v => v.toFixed(1), area: true },
  compact: { label: "Compactness", long: "CNT compact neighborhood score, 0–10", fmt: v => v.toFixed(1), area: true },
  jobs: { label: "Job access", long: "CNT job access score, 0–10", fmt: v => v.toFixed(1), area: true },
};
export const PROFILES = [
  { name: "Regional typical household", short: "Typical", detail: "100% AMI · average size and commuters" },
  { name: "Regional moderate household", short: "Moderate", detail: "80% AMI · average size and commuters" },
  { name: "National typical household", short: "National", detail: "US median income · average size and commuters" },
];
// [LAI region code (CBSA), CNT region (CBSA name)]. LAI's Franklin Co. and Nantucket have no CNT region.
export const REGIONS: [string, string][] = [
  ["12700", "Barnstable Town, MA"],
  ["14460", "Boston-Cambridge-Newton, MA-NH"],
  ["38340", "Pittsfield, MA"],
  ["39300", "Providence-Warwick, RI-MA"],
  ["44140", "Springfield, MA"],
  ["47240", "Vineyard Haven, MA"],
  ["49340", "Worcester, MA-CT"],
  ["all", "All Massachusetts"],
];

// Loaded once per unit (data/cnt_<unit>s.geojson), kept for later mounts.
const loading: Record<string, Promise<Collection<CntArea>>> = {};
export const load = (unit: string) => (loading[unit] ??= getJson(`data/cnt_${unit}s.geojson`));
let tracts: Collection<CntArea> | undefined;
/** Tracts; only call once `config.load()` resolved. Places load on demand in CntView.vue. */
export const loaded = () => tracts!;

export const config: ViewConfig = {
  title: "Massachusetts housing + transportation costs: CNT H+T Index",
  sub: "Costs across Massachusetts tracts and places, from CNT's H+T Index",
  metrics: METRICS,
  profiles: PROFILES,
  regions: REGIONS,
  units: [
    ["tract", "Tracts"],
    ["place", "Places"],
  ],
  load: () => load("tract").then(d => (tracts = d)),
};
