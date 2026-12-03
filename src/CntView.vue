<script setup lang="ts">
// CNT view: tracts or places colored by one CNT metric for one CNT household, plus a read-only detail panel.
// No sliders: CNT publishes only outputs, not the per-household inputs LaiView's sliders need.
import { X } from "lucide";
import type * as maplibregl from "maplibre-gl";
import { computed, shallowRef, watch } from "vue";
import type { CntArea } from "../scripts/lib.ts";
import { type Key, METRICS, PROFILES, REGIONS, load, loaded } from "./cnt.ts";
import Icon from "./Icon.vue";
import { keepNear, tractNo, useAreas, usd } from "./map.ts";
import { COUNTY } from "./model.ts";
import { current, ui } from "./state.ts";

const { map } = defineProps<{ map: maplibregl.Map }>();
const tracts = loaded();
// Places load on first use; tracts show until they arrive.
const places = shallowRef<typeof tracts>();
watch(
  () => current.value.unit,
  u => {
    if (u === "place" && !places.value)
      load("place").then(
        d => (places.value = d),
        err => {
          ui.status = "Couldn't load map data. Reload to try again.";
          throw err;
        },
      );
  },
  { immediate: true },
);
const isPlace = computed(() => current.value.unit === "place" && !!places.value);

const region = computed(() => REGIONS.find(([c]) => c === current.value.region)![1]);
const all = computed(() => current.value.region === "all");
// Substring, not equality: places straddling metros carry both CBSA names, comma-joined. No CBSA name contains another.
const inRegion = (p: CntArea) => all.value || !!p.region?.includes(region.value);
const regionTracts = computed(() => tracts.features.filter(f => inRegion(f.properties)));
const metric = computed(() => METRICS[current.value.metric]);
const profile = computed(() => current.value.profile);
const valueOf = (p: CntArea) => {
  const v = p[metric.value.prop ?? (current.value.metric as Key)];
  return Array.isArray(v) ? v[profile.value] : v;
};
function describe(p: CntArea): [string, string] {
  if (isPlace.value) return [p.name ?? "", "Census place"];
  return [`${p.name}, ${COUNTY[p.geoid.slice(2, 5)]} Co.`, tractNo(p.geoid)];
}

keepNear(map, tracts.features);

const { selected } = useAreas<CntArea>(map, {
  data: () => (isPlace.value ? places.value! : tracts),
  inRegion,
  filter: () => (all.value ? true : ["in", region.value, ["coalesce", ["get", "region"], ""]]),
  value: valueOf,
  label: () => metric.value.long,
  fmt: () => metric.value.fmt,
  describe,
  // Tracts tile the whole state, so they set the region's fit and its Gateway Cities (city names match tract names).
  cities: () => (all.value ? null : [...new Set(regionTracts.value.map(f => f.properties.name))]),
  fit: () => regionTracts.value,
});
ui.amiNote = "AMI: median household income of the area's metro area (CBSA).";

// ---- Detail panel: CNT's values for the clicked area, all three households side by side ----
type HhKey = { [K in Key]: CntArea[K] extends unknown[] ? K : never }[Key];
const pct = (v: number) => v.toFixed(0) + "%";
const one = (v: number) => v.toFixed(1);
const HH_ROWS: [HhKey, string, (v: number) => string][] = [
  ["ht", "H+T, % of income", pct],
  ["h", "Housing, % of income", pct],
  ["t", "Transportation, % of income", pct],
  ["tcost", "Transportation, $/yr", usd],
  ["autos", "Cars", v => v.toFixed(2)],
  ["vmt", "Miles driven, /yr", v => Math.round(v).toLocaleString("en-US")],
  ["transit", "Transit commuters", pct],
];
const AREA_ROWS: [Exclude<Key, HhKey>, string, (v: number) => string][] = [
  ["hcost", "Housing cost, $/month", usd],
  ["rent", "Median gross rent, $/month", usd],
  ["smoc", "Owner costs (mortgage), $/month", usd],
  ["co2", "Driving CO₂, tonnes/yr", one],
  ["compact", "Compactness, 0–10", one],
  ["jobs", "Job access, 0–10", one],
];
const BENCH = 45; // CNT's H+T affordability benchmark, % of income
const val = (v: number | null, f: (v: number) => string) => (v === null ? "no data" : f(v));
const scale = computed(() => Math.max(100, ...selected.value!.ht.map(v => (v ?? 0) + 5))); // % of income at the bar's right edge
const at = (v: number) => (v / scale.value) * 100;
const close = () => (selected.value = null);
</script>

<template>
  <aside v-if="selected" id="panel" aria-live="polite">
    <header class="panel-head">
      <div>
        <h2>{{ describe(selected)[0] }}</h2>
        <div class="sub">{{ describe(selected)[1] }} · {{ selected.hh.toLocaleString("en-US") }} households</div>
      </div>
      <button class="icon" aria-label="Close panel" @click="close"><Icon :icon="X" /></button>
    </header>
    <div class="bars wide">
      <div v-for="(q, i) in PROFILES" :key="i" class="bar-row" :class="{ idle: i !== profile }">
        <span>{{ q.short }}</span>
        <div class="bar">
          <template v-if="selected.h[i] !== null && selected.t[i] !== null">
            <span class="house" :style="{ left: 0, width: at(selected.h[i]!) + '%' }"></span
            ><span class="trans" :style="{ left: at(selected.h[i]!) + '%', width: at(selected.t[i]!) + '%' }"></span>
          </template>
          <span class="tick" :style="{ left: at(BENCH) + '%' }"></span><span class="tick" :style="{ left: at(100) + '%' }"></span>
        </div>
        <b class="num" :class="{ over: (selected.ht[i] ?? 0) >= BENCH }">{{ val(selected.ht[i], pct) }}</b>
      </div>
      <div class="bar-row">
        <span></span>
        <div class="ticks"><b :style="{ left: at(BENCH) + '%' }">{{ BENCH }}%</b><b :style="{ left: at(100) + '%' }">100%</b></div>
        <span></span>
      </div>
      <div class="keys">
        <span><i class="house"></i>Housing</span><span><i class="trans"></i>Transportation</span>
      </div>
      <div class="sub">Share of income spent on H+T</div>
    </div>
    <table>
      <thead>
        <tr>
          <th>Per household</th>
          <th v-for="q in PROFILES" :key="q.short">{{ q.short }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="[k, name, f] in HH_ROWS" :key="k">
          <td>{{ name }}</td>
          <td v-for="(v, i) in selected[k]" :key="i" class="num">{{ val(v, f) }}</td>
        </tr>
      </tbody>
    </table>
    <table>
      <thead>
        <tr>
          <th>{{ isPlace ? "Place" : "Tract" }}, all households</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="[k, name, f] in AREA_ROWS" :key="k">
          <td>{{ name }}</td>
          <td class="num">{{ val(selected[k], f) }}</td>
        </tr>
      </tbody>
    </table>
    <p class="note">
      CNT's modeled values for three standard households, not actual residents (2022 ACS). The dashed line marks CNT's {{ BENCH }}% H+T
      affordability benchmark.
    </p>
  </aside>
</template>
