<script setup lang="ts">
// LAI view: tracts or towns colored by one LAI metric for one household profile, and a detail panel whose
// sliders recompute the household's costs.
import { Briefcase, Car, House, RotateCcw, ShoppingBag, X } from "lucide";
import type * as maplibregl from "maplibre-gl";
import { computed, ref, watch, watchEffect } from "vue";
import Icon from "./Icon.vue";
import { loaded } from "./lai.ts";
import { beforeLabels, boundsOf, tractNo, useAreas, usd } from "./map.ts";
import {
  type Baseline,
  COUNTY,
  type Costs,
  METRICS,
  type Place,
  PROFILES,
  R,
  REGIONS,
  baseline,
  compute,
  deriveCosts,
  metricValue,
  townsOf,
} from "./model.ts";
import { current, ui } from "./state.ts";

// A tract, or a town (townsOf) carrying its tract count, or the GEOID of the tract it shares.
type Shown = Place & { tracts?: number; shares?: string };
type Slider = "inc" | "hmo" | "autos" | "vmt" | "trips";

const { map } = defineProps<{ map: maplibregl.Map }>();
const [tracts, shapes] = loaded();
const towns = { type: "FeatureCollection" as const, features: townsOf(tracts.features, shapes.features) };
const byTract = new Map(tracts.features.map(f => [f.properties.geoid, f.properties]));
// Per-car/per-mile costs are LAI-wide, but small regions lack some income groups (Worcester has no group 5),
// so take them from the whole state; trip-cost medians stay regional.
const { binCost } = deriveCosts(tracts.features);

const region = computed(() => (current.value.region === "all" ? "all" : +current.value.region));
const inRegion = (p: { region: number | null }) => region.value === "all" || p.region === region.value;
const regionTracts = computed(() => tracts.features.filter(f => inRegion(f.properties)));
const tripCost = computed(() => deriveCosts(regionTracts.value).tripCost);
const profile = computed(() => current.value.profile);
const metric = computed(() => METRICS[current.value.metric]);
const unit = computed(() => current.value.unit); // "tract" or "town"
const isTown = computed(() => unit.value === "town");
// Which panel parts the metric shows (METRICS[].show).
const has = (k: string) => metric.value.show.includes(k);
// Town area values are not town medians (townsOf), so say what they are.
const metricLong = computed(() =>
  isTown.value && metric.value.area
    ? "Household-weighted mean of tract values: " + metric.value.long
    : metric.value.long + (isTown.value ? " · town averages" : ""),
);
const placeName = (p: Shown) => `${p.town}, ${COUNTY[p.county]} Co.`;
const subName = (p: Shown) =>
  p.shares
    ? `Shares ${byTract.get(p.shares)!.town}'s ${tractNo(p.shares)}`
    : p.tracts
      ? `Average of ${p.tracts} tract${p.tracts > 1 ? "s" : ""}`
      : tractNo(p.geoid);

// Keep the view near the state: pan limited to the data extent plus a margin, zoom out at most 1.5 levels past the fit.
// Margin must cover the zoom-out: bounds 3x the extent ≈ 2^1.58, so maxBounds doesn't clamp before minZoom does.
const bounds = boundsOf(tracts.features);
map.fitBounds(bounds, { padding: 24, duration: 0 });
const [w, s, e, n] = bounds.toArray().flat();
map.setMaxBounds([
  [w - (e - w), s - (n - s)],
  [e + (e - w), n + (n - s)],
]);
map.setMinZoom(map.getZoom() - 1.5);

const { selected } = useAreas<Shown>(map, {
  data: () => (isTown.value ? towns : tracts),
  inRegion,
  filter: () => (region.value === "all" ? true : ["==", ["get", "region"], region.value]),
  value: p => metricValue(p, profile.value, current.value.metric),
  label: () => metricLong.value,
  fmt: () => metric.value.fmt,
  describe: p => [placeName(p), subName(p)],
  // Gateway city names match tract `town`s, so a city belongs to the region whose tracts carry its name.
  cities: () => (region.value === "all" ? null : [...new Set(regionTracts.value.map(f => f.properties.town))]),
  fit: () => regionTracts.value,
  slab: true,
});

// Data area outline (fetch_area.ts): outer edge of the region's LAI tracts (or the state for "all").
map.addSource("area", { type: "geojson", data: new URL("data/study_area.geojson", location.href).href });
map.addLayer(
  {
    id: "area",
    type: "line",
    source: "area",
    layout: { "line-join": "round" },
    paint: { "line-color": "#888", "line-width": 1, "line-opacity": 0.9 },
  },
  beforeLabels(map),
);
watchEffect(() => map.setFilter("area", ["==", ["get", "region"], region.value]));

// LAI fixes each profile's income region-wide, so any tract in the region shows it.
watchEffect(() => {
  const name = REGIONS.find(([v]) => v === region.value)?.[1];
  ui.incomes = PROFILES.map((_, i) => (region.value === "all" ? "varies" : usd(regionTracts.value[0].properties.p[i][R.INC])));
  ui.amiNote = `AMI: median household income for ${name ?? "each tract's region"} (LAI metro or county).`;
});

// ---- Detail panel ----
type State = Record<Slider, number> & { base: Baseline & { trips: number }; tripCost: number; touched: boolean };
const st = ref<State | null>(null);
// Model values for the selected area and household; also the "Reset to model values" button.
function resetSliders() {
  const p = selected.value;
  if (!p) return (st.value = null);
  const row = p.p[profile.value];
  const b = baseline(row);
  st.value = {
    base: { ...b, trips: row[R.TRIPS] },
    inc: b.inc,
    hmo: row[R.HMO],
    autos: b.autos,
    vmt: b.vmt,
    trips: row[R.TRIPS],
    tripCost: row[R.TRIPS] > 0 ? row[R.CTRANSIT] / row[R.TRIPS] : tripCost.value[profile.value],
    touched: false,
  };
}
watch([selected, profile, tripCost], resetSliders, { immediate: true });

const custom = computed(() => compute(st.value!, binCost));
const model = computed(() => {
  const s = st.value!;
  return compute({ ...s, inc: s.base.inc, hmo: s.base.h / 12, autos: s.base.autos, vmt: s.base.vmt, trips: s.base.trips }, binCost);
});

type SliderRow = {
  key: Slider;
  label: string;
  min: number;
  max: number;
  step: number;
  text: (v: number) => string;
  base: number;
  tip?: string;
  cost?: number;
};
const sliders = computed(() => {
  const s = st.value!,
    b = s.base,
    r = custom.value,
    int = (v: number) => Math.round(v).toLocaleString("en-US");
  const household: SliderRow[] = [
    ...(has("inc")
      ? [{ key: "inc", label: "Income, $/yr", min: 5000, max: Math.max(250000, b.inc * 2), step: 1000, text: usd, base: b.inc } as const]
      : []),
    ...(has("h")
      ? [
          {
            key: "hmo",
            label: "Housing cost, $/month",
            min: 0,
            max: Math.max(6000, Math.ceil(b.h / 6 / 100) * 100),
            step: 25,
            text: usd,
            base: b.h / 12,
          } as const,
        ]
      : []),
  ];
  const travel: SliderRow[] = has("t")
    ? [
        {
          key: "autos",
          label: "Cars per household",
          min: 0,
          max: 4,
          step: 0.05,
          text: v => v.toFixed(2),
          base: b.autos,
          cost: r.own,
          tip: `${s.autos.toFixed(2)} cars × ${usd(r.c.auto)} per car per year (LAI cost for this income bin)`,
        },
        {
          key: "vmt",
          label: "Miles driven per household, /yr",
          min: 0,
          max: 60000,
          step: 250,
          text: int,
          base: b.vmt,
          cost: r.drive,
          tip: `${int(s.vmt)} miles × $${r.c.mile.toFixed(3)} per mile (LAI cost for this income bin)`,
        },
        {
          key: "trips",
          label: "Transit trips per household, /yr",
          min: 0,
          max: Math.max(1500, Math.ceil((b.trips * 2) / 100) * 100),
          step: 10,
          text: int,
          base: b.trips,
          cost: r.transit,
          tip: `${int(s.trips)} trips × $${s.tripCost.toFixed(2)} per trip (this ${unit.value}'s modeled average)`,
        },
      ]
    : [];
  return { household, travel };
});
// Within display rounding of the model value counts as unchanged.
const EPS: Record<Slider, number> = { inc: 1, hmo: 1, autos: 0.005, vmt: 1, trips: 1 };
const changed = (x: SliderRow) => Math.abs(st.value![x.key] - x.base) >= EPS[x.key];
// Marker at the model value; the offset keeps it centered under where the 16px thumb sat.
function markAt(x: SliderRow) {
  const f = Math.min(1, Math.max(0, (x.base - x.min) / (x.max - x.min)));
  return `calc(${f * 100}% + ${(0.5 - f) * 16}px)`;
}

// Share of income spent on the parts this metric covers; benchmarks are CNT's 45% H+T, 30% H, 15% T.
const shares = computed(() => {
  const H = has("h"),
    T = has("t");
  const part = (x: Costs) => (H ? x.h : 0) + (T ? x.t : 0);
  const share = (x: Costs) => (part(x) / x.inc) * 100;
  const scale = Math.max(100, share(model.value) + 5, share(custom.value) + 5); // both bars share the right edge
  const at = (v: number) => (v / scale) * 100;
  const keys: [keyof Costs, string][] =
    H && T
      ? [
          ["h", "Housing"],
          ["t", "Transportation"],
        ]
      : H
        ? [["h", "Housing"]]
        : [
            ["own", "Owning cars"],
            ["drive", "Driving"],
            ["transit", "Transit"],
          ];
  const CLS: Record<string, string> = { h: "house", t: "trans", own: "own", drive: "drive", transit: "transit" };
  const bar = (x: Costs) => {
    let left = 0;
    return keys.map(([k]) => {
      const width = at(((x[k] as number) / x.inc) * 100);
      const seg = { cls: CLS[k], left, width };
      left += width;
      return seg;
    });
  };
  return {
    H,
    T,
    part,
    bench: H && T ? 45 : H ? 30 : 15,
    what: H && T ? "H+T" : H ? "housing" : "transportation",
    share,
    at,
    keys: keys.map(([k, label]) => ({ cls: CLS[k], label })),
    bars: [
      { label: "Model", x: model.value, segs: bar(model.value), idle: false },
      { label: "Custom", x: custom.value, segs: bar(custom.value), idle: !st.value!.touched },
    ],
  };
});

const pct = (v: number) => v.toFixed(1) + "%";
const rows = computed(() => {
  const b = model.value,
    r = custom.value,
    { H, T, part } = shares.value;
  const out: { name: string; b: number; r: number; f: (v: number) => string; sum?: boolean }[] = [];
  if (H) out.push({ name: "Housing", b: b.h, r: r.h, f: usd });
  if (T)
    out.push(
      { name: "Owning cars", b: b.own, r: r.own, f: usd },
      { name: "Driving", b: b.drive, r: r.drive, f: usd },
      { name: "Transit", b: b.transit, r: r.transit, f: usd },
      { name: "Transportation (T)", b: b.t, r: r.t, f: usd, sum: true },
    );
  if (H && T) out.push({ name: "H + T", b: b.h + b.t, r: r.h + r.t, f: usd });
  if (has("pct"))
    out.push({
      name: `${H && T ? "H + T" : H ? "Housing" : "T"}, % of income`,
      b: (part(b) / b.inc) * 100,
      r: (part(r) / r.inc) * 100,
      f: pct,
    });
  return out;
});
const area = computed(() => (isTown.value ? "Town" : "Tract"));
const avgOf = (what: string) => (isTown.value ? `Household-weighted average of its tracts' ${what}` : "");
const med = computed(() => selected.value?.med ?? []);
const close = () => (selected.value = null);
</script>

<template>
  <aside v-if="selected && st" id="panel" aria-live="polite">
    <header class="panel-head">
      <div>
        <h2>{{ placeName(selected) }}</h2>
        <div class="sub">
          {{ subName(selected) }} · {{ selected.hh.toLocaleString("en-US") }} households<template v-if="!metric.area">
            · {{ PROFILES[profile].name }}</template
          >
        </div>
      </div>
      <button class="icon" aria-label="Close panel" @click="close"><Icon :icon="X" /></button>
    </header>

    <div v-if="has('pct')" class="bars">
      <div v-for="bar in shares.bars" :key="bar.label" class="bar-row" :class="{ idle: bar.idle }">
        <span>{{ bar.label }}</span>
        <div class="bar">
          <span v-for="sg in bar.segs" :key="sg.cls" :class="sg.cls" :style="{ left: sg.left + '%', width: sg.width + '%' }"></span>
          <span class="tick" :style="{ left: shares.at(shares.bench) + '%' }"></span
          ><span class="tick" :style="{ left: shares.at(100) + '%' }"></span>
        </div>
        <b class="num" :class="{ over: shares.share(bar.x) >= shares.bench }">{{ pct(shares.share(bar.x)) }}</b>
      </div>
      <div class="bar-row">
        <span></span>
        <div class="ticks">
          <b :style="{ left: shares.at(shares.bench) + '%' }">{{ shares.bench }}%</b><b :style="{ left: shares.at(100) + '%' }">100%</b>
        </div>
        <span></span>
      </div>
      <div class="keys">
        <span v-for="k in shares.keys" :key="k.cls"><i :class="k.cls"></i>{{ k.label }}</span>
      </div>
      <div class="sub">Share of income spent on {{ shares.what }}</div>
    </div>

    <div v-if="current.metric === 'mhi'" class="card">
      <h3><Icon :icon="House" /> {{ area }} income</h3>
      <p class="sub">
        {{ avgOf("median household incomes") || "Median household income" }} (ACS 2012–16 5-year, 2016 $):
        <b class="num">{{ selected.mhi !== null && selected.mhi > 0 ? usd(selected.mhi) : "no data" }}</b>
      </p>
    </div>
    <div v-if="current.metric === 'jobs'" class="card">
      <h3><Icon :icon="Briefcase" /> {{ area }} job access</h3>
      <p class="sub">
        {{ avgOf("job access index") || "Job access index" }}: jobs nearby, closer ones counting more (LAI, from LODES 2014):
        <b class="num">{{ Math.round(selected.jobs).toLocaleString("en-US") }}</b>. The model's strongest place input for transit use.
        <a href="methodology.html#lai">Methodology</a>
      </p>
    </div>
    <div v-if="current.metric === 'retail'" class="card">
      <h3><Icon :icon="ShoppingBag" /> {{ area }} retail access</h3>
      <p class="sub">
        {{ avgOf("retail access index") || "Retail access index" }}: retail jobs nearby, closer ones counting more (LAI, from LODES 2014):
        <b class="num">{{ Math.round(selected.retail).toLocaleString("en-US") }}</b>. A stand-in for nearby shops.
        <a href="methodology.html#lai">Methodology</a>
      </p>
    </div>
    <div v-if="metric.med !== undefined" class="card">
      <h3><Icon :icon="House" /> {{ area }} housing costs, $/month</h3>
      <p class="sub">
        {{ avgOf("medians") || "Medians" }} (ACS 2012–16 5-year, 2016 $): rent <b class="num">{{ med[0] ? usd(med[0]) : "no data" }}</b> ·
        owners with a mortgage <b class="num">{{ med[1] ? usd(med[1]) : "no data" }}</b> · all homes
        <b class="num">{{ med[2] ? usd(med[2]) : "no data" }}</b>
      </p>
    </div>

    <template
      v-for="[group, title, icon] in [
        ['household', 'Household', House],
        ['travel', 'Travel', Car],
      ] as const"
      :key="group"
    >
      <div v-if="sliders[group].length" class="card">
        <h3><Icon :icon="icon" /> {{ title }}</h3>
        <div v-for="x in sliders[group]" :key="x.key" class="slider">
          <div class="slider-top">
            <label :for="x.key">{{ x.label }}</label><span class="num" :class="{ changed: changed(x) }">{{ x.text(st[x.key]) }}</span>
          </div>
          <div class="track">
            <input
              :id="x.key"
              v-model.number="st[x.key]"
              type="range"
              :min="x.min"
              :max="x.max"
              :step="x.step"
              @input="st.touched = true"
            />
            <span class="orig" :hidden="!changed(x)" :style="{ left: markAt(x) }"></span>
          </div>
          <div class="slider-base">
            <span>model: {{ x.text(x.base) }}</span
            ><span class="num" :data-tip="x.tip" :aria-description="x.tip">{{ x.cost === undefined ? "" : usd(x.cost) + "/yr" }}</span>
          </div>
        </div>
      </div>
    </template>
    <template v-if="has('inc') || has('h') || has('t')">
      <button v-if="st.touched" class="btn" @click="resetSliders"><Icon :icon="RotateCcw" /> Reset to model values</button>
    </template>

    <table v-if="rows.length">
      <thead>
        <tr>
          <th>Per year</th>
          <th>Model</th>
          <template v-if="st.touched"
            ><th>Custom</th>
            <th>Change</th></template
          >
        </tr>
      </thead>
      <tbody>
        <template v-for="row in rows" :key="row.name">
          <tr v-if="row.sum" class="sum">
            <td :colspan="st.touched ? 4 : 2"></td>
          </tr>
          <tr>
            <td>{{ row.name }}</td>
            <td class="num">{{ row.f(row.b) }}</td>
            <template v-if="st.touched">
              <td class="num">{{ row.f(row.r) }}</td>
              <td class="num" :class="Math.abs(row.r - row.b) < 0.5 ? '' : row.r > row.b ? 'up' : 'down'">
                {{ row.r - row.b >= 0 ? "+" : "−" }}{{ row.f(Math.abs(row.r - row.b)) }}
              </td>
            </template>
          </tr>
        </template>
      </tbody>
    </table>
    <div v-if="has('t')" class="sub">
      Unit costs: {{ usd(custom.c.auto) }} per car per year · ${{ custom.c.mile.toFixed(3) }} per mile · ${{ st.tripCost.toFixed(2) }} per
      transit trip
    </div>
    <p v-if="has('inc') || has('h') || has('t')" class="note">
      <template v-if="has('t')"
        >T = cars × cost per car + miles × cost per mile + transit trips × cost per trip. Costs per car and per mile follow LAI's income
        bins; cost per trip is this {{ unit }}'s modeled average.
      </template>
      Sliders change a household's behavior in this place; they do not predict what policy would cause.
      <a href="methodology.html#browser">How this is computed</a>
    </p>
  </aside>
</template>
