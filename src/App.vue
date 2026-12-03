<script setup lang="ts">
// Page shell: one map shared by both data sources. Switching tabs swaps the mounted view (its layers and panel)
// and keeps the basemap and camera.
import { BookOpen, ExternalLink, RotateCcw } from "lucide";
import type * as maplibregl from "maplibre-gl";
import { computed, nextTick, onMounted, shallowRef, useTemplateRef, watch, watchEffect } from "vue";
import CntView from "./CntView.vue";
import Icon from "./Icon.vue";
import LaiView from "./LaiView.vue";
import { createMap } from "./map.ts";
import { VIEWS, current, dirty, filters, queryOf, regionIn, reset, ui } from "./state.ts";

const COMPONENTS = { lai: LaiView, cnt: CntView };
const TABS = [
  ["lai", "LAI 2016"],
  ["cnt", "CNT H+T 2022"],
] as const;
const CHIPS = ["ht", "h", "t"]; // every other metric goes in the "Select other" menu

const mapEl = useTemplateRef("mapEl");
const map = shallowRef<maplibregl.Map>();
/** The view whose data loaded and whose layers are on the map. */
const mounted = shallowRef<keyof typeof VIEWS>();
/** The last view mounted; unlike `mounted`, kept while a switch loads, so rapid tab clicks still keep the camera. */
let shown: keyof typeof VIEWS | undefined;

const c = computed(() => current.value.config);
const metric = computed({ get: () => current.value.metric, set: v => (filters.metric = v) });
const other = computed({ get: () => (CHIPS.includes(metric.value) ? "" : metric.value), set: v => (metric.value = v) });
const others = computed(() => Object.entries(c.value.metrics).filter(([k]) => !CHIPS.includes(k)));
const profile = computed({ get: () => current.value.profile, set: v => (filters.hh = String(v)) });
const region = computed({ get: () => current.value.region, set: v => (filters.region = v) });
const unit = computed({ get: () => current.value.unit, set: v => (filters.unit = v) });

watchEffect(() => (document.title = c.value.title));
onMounted(async () => (map.value = await createMap(mapEl.value!)));

watch(
  // Getter, not the shallowRef itself: a shallow ref in a multi-source watch fires on every filter change.
  [() => current.value.view, () => map.value],
  async ([v, m]) => {
    if (!m) return;
    const prev = shown,
      camera = { center: m.getCenter(), zoom: m.getZoom() };
    mounted.value = undefined;
    ui.status = "Loading map data…";
    try {
      await VIEWS[v].load();
    } catch (err) {
      ui.status = "Couldn't load map data. Reload to try again.";
      throw err;
    }
    if (current.value.view !== v) return; // a later tab switch won the race
    mounted.value = shown = v;
    ui.status = "";
    await nextTick();
    // Same region shown in both views: stay where the user was instead of the view's region fit. Compare the
    // regions each view resolves to: one may lack the URL's region and fall back to the default.
    if (prev && regionIn(prev, filters.region) === current.value.region) m.jumpTo(camera);
    VIEWS[v === "lai" ? "cnt" : "lai"].load().catch(() => {}); // warm the other tab; errors surface if it opens
  },
  { immediate: true },
);

const tabHref = (v: string) => `?${queryOf({ ...filters, data: v })}`;
function openTab(e: MouseEvent, v: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
  e.preventDefault();
  filters.data = v;
}
</script>

<template>
  <div class="app">
    <nav class="sidebar" aria-label="Map controls">
      <nav class="seg tabs" aria-label="Data source">
        <a
          v-for="[v, label] in TABS"
          :key="v"
          :href="tabHref(v)"
          :aria-current="current.view === v ? 'page' : undefined"
          @click="openTab($event, v)"
          ><span>{{ label }}</span></a
        >
      </nav>
      <header class="brand">
        <h1>Housing + Transportation</h1>
        <p class="sub">{{ c.sub }}</p>
      </header>

      <section :inert="!mounted">
        <h2 class="step"><span>1</span>Color map by</h2>
        <div class="chips" role="radiogroup" aria-label="Map metric">
          <label v-for="k in CHIPS" :key="k" class="chip"
            ><input v-model="metric" type="radio" name="metric" :value="k" /><span>{{ c.metrics[k].label }}</span></label
          >
          <!-- required + hidden empty option: the select is :valid only while one of its metrics is active. -->
          <label class="chip"
            ><span id="other-name">{{ other ? c.metrics[other].label : "Select other" }} ▾</span
            ><select v-model="other" class="cover" required>
              <option value="" hidden>Select other</option>
              <option v-for="[k, m] in others" :key="k" :value="k">{{ m.label }}</option>
            </select></label
          >
        </div>
      </section>

      <section :inert="!mounted">
        <h2 class="step"><span>2</span>Household</h2>
        <div class="options" role="radiogroup" aria-label="Household profile">
          <label v-for="(p, i) in c.profiles" :key="i" class="opt">
            <!-- Area metrics are the same for every household. -->
            <input v-model="profile" type="radio" name="profile" :value="i" :disabled="c.metrics[metric].area" />
            <span class="opt-text"><b>{{ p.name }}</b><small>{{ p.detail }}</small></span>
            <span v-if="ui.incomes[i]" class="opt-inc num">{{ ui.incomes[i] }}</span>
          </label>
        </div>
        <p class="note">{{ ui.amiNote }}</p>
      </section>

      <button class="btn" :disabled="!dirty" @click="reset"><Icon :icon="RotateCcw" /> Reset filters</button>

      <footer v-if="current.view === 'lai'" class="source">
        <a class="doc-link" href="methodology.html"><Icon :icon="BookOpen" /> Data and methodology</a>
        Data: HUD/DOT
        <a href="https://www.hudexchange.info/programs/location-affordability-index/" target="_blank" rel="noopener"
          >Location Affordability Index v3 <Icon :icon="ExternalLink"
        /></a>
        (2012–16 ACS). In the detail panel, the dashed line marks CNT's affordability benchmark.
      </footer>
      <footer v-else class="source">
        Data: Center for Neighborhood Technology
        <a href="https://htaindex.cnt.org/" target="_blank" rel="noopener"
          >Housing and Transportation (H+T®) Affordability Index <Icon :icon="ExternalLink"
        /></a>
        (2022 ACS; 2020 tracts and census places). Census places cover cities and villages, not most towns. Modeled costs for standard
        households, not actual residents. The Center for Neighborhood Technology bears no responsibility for the analyses or interpretations
        of the data presented here.
      </footer>
    </nav>

    <main id="map" ref="mapEl" aria-label="Map of census areas">
      <div class="map-toggles" :inert="!mounted">
        <label class="toggle map-toggle"
          >Region
          <select v-model="region">
            <option v-for="[r, name] in c.regions" :key="r" :value="r">{{ name }}</option>
          </select></label
        >
        <div class="seg" role="radiogroup" aria-label="Map areas">
          <label v-for="[u, label] in c.units" :key="u"
            ><input v-model="unit" type="radio" name="unit" :value="u" /><span>{{ label }}</span></label
          >
        </div>
        <label class="toggle map-toggle"
          ><input v-model="filters.roads" type="checkbox" true-value="1" false-value="" /> Roads and rail</label
        >
        <label class="toggle map-toggle"
          ><input v-model="filters.transit" type="checkbox" true-value="1" false-value="" /> MBTA lines</label
        >
        <label class="toggle map-toggle"
          ><input v-model="filters.gateway" type="checkbox" true-value="1" false-value="" /> Gateway Cities</label
        >
      </div>
      <div class="legend" :style="{ '--n': ui.legend?.colors.length }">
        <template v-if="ui.status">{{ ui.status }}</template>
        <template v-else-if="ui.legend">
          <div class="legend-title">{{ ui.legend.title }}</div>
          <div class="legend-bar"><i v-for="col in ui.legend.colors" :key="col" :style="{ background: col }"></i></div>
          <div class="legend-ticks num">
            <span v-for="(t, i) in ui.legend.ticks" :key="i">{{ t }}</span>
          </div>
        </template>
      </div>
    </main>

    <component :is="COMPONENTS[mounted]" v-if="map && mounted" :key="mounted" :map="map" />
  </div>
</template>
