// HUD/DOT Location Affordability Index view: config and data. Map and panel: LaiView.vue.
import type { TownShape, Tract } from "../scripts/lib.ts";
import { type Collection, getJson } from "./data.ts";
import { METRICS, PROFILES, REGIONS } from "./model.ts";
import type { ViewConfig } from "./state.ts";

let loading: Promise<[Collection<Tract>, Collection<TownShape>]> | undefined;
let data: [Collection<Tract>, Collection<TownShape>] | undefined;
/** Tracts and town shapes; only call once `config.load()` resolved. */
export const loaded = () => data!;

export const config: ViewConfig = {
  title: "Massachusetts housing + transportation costs: LAI 2016",
  sub: "Costs across Massachusetts, by region, based on HUD/DOT Location Affordability Index (March 2019)",
  metrics: METRICS,
  profiles: PROFILES,
  regions: [...REGIONS.map(([c, name]): [string, string] => [String(c), name]), ["all", "All Massachusetts"]],
  units: [
    ["tract", "Tracts"],
    ["town", "Towns"],
  ],
  load: () =>
    (loading ??= Promise.all([
      getJson<Collection<Tract>>("data/lai_tracts.geojson"),
      getJson<Collection<TownShape>>("data/towns.geojson"),
    ])).then(d => (data = d)),
};
