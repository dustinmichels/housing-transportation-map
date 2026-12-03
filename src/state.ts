// App state shared by the sidebar (App.vue) and the map views (LaiView.vue, CntView.vue).
import { computed, reactive, watch } from "vue";
import { config as cnt } from "./cnt.ts";
import { config as lai } from "./lai.ts";

export type Metric = {
  label: string;
  long: string;
  fmt: (v: number) => string;
  /** One value per area, the same for every household profile. */
  area?: boolean;
};
export type ViewConfig = {
  title: string;
  sub: string;
  metrics: Record<string, Metric>;
  profiles: { name: string; detail: string }[];
  /** [URL code, menu label]; codes are LAI's region codes in both views, so a region carries across tabs. */
  regions: [string, string][];
  units: [string, string][];
  /** Loads (once) the data the view needs before it mounts. */
  load: () => Promise<unknown>;
};
export const VIEWS = { lai, cnt };

// Every filter lives in the URL query, so a view survives reloads and can be shared. Defaults are left out.
const DEFAULTS = {
  data: "lai",
  metric: "ht",
  hh: "0",
  region: "14460", // Greater Boston
  unit: "tract",
  roads: "",
  transit: "",
  gateway: "",
};
type Filters = typeof DEFAULTS;
const fromUrl = (): Filters => {
  const q = new URLSearchParams(location.search);
  return Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, q.get(k) ?? d])) as Filters;
};
/** Raw URL values; read validated ones from `current`. */
export const filters = reactive(fromUrl());
/** URL query for filters `f`, defaults left out. */
export const queryOf = (f: Filters) => new URLSearchParams(Object.entries(f).filter(([k, v]) => v !== DEFAULTS[k as keyof Filters]));

// Switching data source adds a history entry (back returns to the other tab); other changes replace it.
let lastData = filters.data;
watch(filters, f => {
  const q = queryOf(f);
  const url = q.size ? `?${q}` : location.pathname;
  if (f.data === lastData) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  lastData = f.data;
});
addEventListener("popstate", () => {
  const f = fromUrl();
  lastData = f.data;
  Object.assign(filters, f);
});

/** Filters set away from their defaults; the data-source tab is not a filter. */
export const dirty = computed(() => Object.entries(DEFAULTS).some(([k, d]) => k !== "data" && filters[k as keyof Filters] !== d));
export const reset = () => Object.assign(filters, DEFAULTS, { data: filters.data });

/** `region` if view `v` has it, else the default region. */
export const regionIn = (v: keyof typeof VIEWS, region: string) =>
  VIEWS[v].regions.some(([r]) => r === region) ? region : DEFAULTS.region;

/** Filters checked against the active view; values it lacks fall back to the defaults. */
export const current = computed(() => {
  const view = filters.data === "cnt" ? "cnt" : "lai",
    c = VIEWS[view],
    hh = Number(filters.hh);
  return {
    view,
    config: c,
    metric: Object.hasOwn(c.metrics, filters.metric) ? filters.metric : DEFAULTS.metric,
    profile: Number.isInteger(hh) && hh >= 0 && hh < c.profiles.length ? hh : 0,
    region: regionIn(view, filters.region),
    unit: c.units.some(([u]) => u === filters.unit) ? filters.unit : DEFAULTS.unit,
  } as const;
});

/** Written by the mounted view, shown by App.vue. */
export const ui = reactive({
  status: "Loading map data…",
  legend: null as { title: string; colors: string[]; ticks: string[] } | null,
  /** Per-profile income labels, when the view has them. */
  incomes: [] as string[],
  amiNote: "",
});
