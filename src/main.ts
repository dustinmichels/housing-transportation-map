import { BookOpen, Car, ChartLine, ExternalLink, House, RotateCcw, X, createIcons } from "lucide";
import * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, FillLayerSpecification, FilterSpecification, GeoJSONSource, LayerSpecification, LineLayerSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// The bundler can't follow maplibre's import.meta.url worker lookup; ship the worker as an asset instead.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs" with { type: "file" };
import type { Feature, TownShape, Tract } from "../scripts/lib.ts";
import "./hint.ts";
import {
  BOSTON,
  type Baseline,
  type BinCost,
  COUNTY,
  type Costs,
  METRICS,
  type Place,
  PROFILES,
  R,
  REGIONS,
  TO_2026,
  baseline,
  compute,
  convert,
  deriveCosts,
  metricValue,
  townsOf,
} from "./model.ts";

// A tract, or a town (townsOf) carrying its tract count.
type Shown = Feature<Place & { tracts?: number }>;
type Slider = "inc" | "hmo" | "autos" | "vmt" | "trips";
type State = Record<Slider, number> & {
  base: Baseline & { trips: number };
  link: boolean;
  tripCost: number;
  milesPerCar: number | null;
  touched?: boolean;
};
type MapData = Parameters<GeoJSONSource["setData"]>[0];

maplibregl.setWorkerUrl(workerUrl);
const drawIcons = (root: Element | Document) => createIcons({ icons: { BookOpen, Car, ChartLine, ExternalLink, House, RotateCcw, X }, root });
drawIcons(document);

const COLORS = ["#f7f4e9", "#f1dfb8", "#e8c088", "#d9985f", "#c0703f", "#9c4b2a", "#6e2f1b"];
// Every id passed is in index.html or the rendered panel; update() checks the panel ones that may be absent.
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const usd = (v: number) => "$" + Math.round(v).toLocaleString();
const pct = (v: number) => v.toFixed(1) + "%";
// Which detail-panel parts the current metric shows (METRICS[].show).
const has = (k: string) => METRICS[metric].show.includes(k);

let features!: Shown[],
  costs!: { binCost: BinCost; tripCost: number[] },
  selected: Shown | null = null,
  state: State | null = null,
  hovered: string | null = null;
let profile = 0,
  metric = "ht",
  incF = 1,
  yrTag = "",
  year = "2016",
  unit = "tract"; // "tract" or "town": what the map colors
// ?region= is a REGIONS code or "all"; anything else falls back to Boston.
const qRegion = new URLSearchParams(location.search).get("region");
let region: number | "all" = qRegion === "all" ? "all" : (REGIONS.find(([v]) => String(v) === qRegion)?.[0] ?? BOSTON);
const byId = new Map<string, Shown>();
// Re-open the panel on the current view's copy of the selected tract.
const reselect = () => {
  if (selected) select(byId.get(selected.properties.geoid)!);
};

// Controls act on data that loads below; keep them inert until then. Links and text stay usable.
const controls = document.querySelectorAll<HTMLElement>("#metrics, #profiles, #year, .map-toggles");
for (const el of controls) el.inert = true;

// ---- Sidebar menu ----
const TOP_HH = [0, 6]; // median- and moderate-income families; the rest go in the "Other" list
const hhOpt = (i: number) => `
  <label class="opt">
    <input type="radio" name="profile" value="${i}" ${i === profile ? "checked" : ""}>
    <span class="opt-text"><b>${PROFILES[i].name}</b><small>${PROFILES[i].detail}</small></span>
    <span class="opt-inc num" id="inc-${i}"></span>
  </label>`;
// One radio group: the other profiles sit in a <details>, whose summary shows the choice while folded.
$("profiles").innerHTML =
  TOP_HH.map(hhOpt).join("") +
  `<details id="more-hh">
    <summary class="opt">
      <span class="opt-text"><b id="other-hh-name"></b><small id="other-hh-detail"></small></span>
      <span class="opt-inc num" id="inc-other"></span>
    </summary>
    <div class="options">${PROFILES.map((_, i) => (TOP_HH.includes(i) ? "" : hhOpt(i))).join("")}</div>
  </details>`;
// LAI fixes each profile's income region-wide, so any tract in the region shows it.
const incOf = (i: number) => (region === "all" ? "varies" : usd(features[0].properties.p[i][R.INC]));
function hhLabels() {
  PROFILES.forEach((_, i) => ($(`inc-${i}`).textContent = incOf(i)));
  const o = TOP_HH.includes(profile) ? null : profile;
  const open = $<HTMLDetailsElement>("more-hh").open;
  $("other-hh-name").textContent = `${o === null || open ? "Other household types" : PROFILES[o].name} ${open ? "▴" : "▾"}`;
  $("other-hh-detail").textContent =
    o === null || open ? `${PROFILES.length - TOP_HH.length} more, with size, income and commuters` : PROFILES[o].detail;
  $("inc-other").textContent = o === null || open ? "" : incOf(o);
  const name = REGIONS.find(([v]) => v === region)?.[1];
  $("ami-note").textContent =
    `AMI: median household income for ${name ?? "each tract's region"} (LAI metro or county), not national. Map income is each tract's own median.`;
}
$("more-hh").addEventListener("toggle", hhLabels);
// Mouse, Enter and Space all reach the summary as a click; cancelling it keeps the list shut while household is moot.
$("more-hh")
  .querySelector("summary")!
  .addEventListener("click", e => METRICS[metric].acs && e.preventDefault());
const CHIPS = ["ht", "h", "t"]; // every other metric goes in the "Other" dropdown
$("metrics").innerHTML =
  CHIPS.map(
    k => `
  <label class="chip"><input type="radio" name="metric" value="${k}" ${k === metric ? "checked" : ""}><span>${METRICS[k].label}</span></label>`,
  ).join("") +
  // required + hidden empty option: the select is :valid only while one of its metrics is active.
  `<label class="chip"><span id="other-name">Select other ▾</span><select id="other" class="cover" required><option value="" hidden>Select other</option>${Object.entries(
    METRICS,
  )
    .filter(([k]) => !CHIPS.includes(k))
    .map(([k, m]) => `<option value="${k}">${m.label}</option>`)
    .join("")}</select></label>`;
$("profiles").addEventListener("change", e => {
  profile = +(e.target as HTMLInputElement).value;
  $<HTMLDetailsElement>("more-hh").open = false;
  hhLabels();
  restyle();
  reselect();
});
$("metrics").addEventListener("change", e => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  metric = t.value;
  // Chips and dropdown are one choice: picking one clears the other.
  if (t.id === "other") for (const r of $("metrics").querySelectorAll("input")) r.checked = false;
  else $<HTMLSelectElement>("other").value = "";
  $("other-name").textContent = `${$<HTMLSelectElement>("other").value ? METRICS[metric].label : "Select other"} ▾`;
  // Tract ACS values (income, home-cost medians) are not tied to a household profile.
  for (const r of $("profiles").querySelectorAll("input")) r.disabled = !!METRICS[metric].acs;
  $("more-hh").querySelector("summary")!.ariaDisabled = String(!!METRICS[metric].acs);
  if (METRICS[metric].acs) $<HTMLDetailsElement>("more-hh").open = false;
  restyle();
  if (selected) renderPanel();
});
$("year").addEventListener("change", e => {
  setYear((e.target as HTMLInputElement).value);
  restyle();
  reselect();
});
$("region").innerHTML = [...REGIONS, ["all", "All Massachusetts"]].map(([v, name]) => `<option value="${v}">${name}</option>`).join("");
$<HTMLSelectElement>("region").value = String(region);
$("region").addEventListener("change", e => {
  const v = (e.target as HTMLSelectElement).value;
  setRegion(v === "all" ? "all" : +v);
});
$("unit").addEventListener("change", e => {
  unit = (e.target as HTMLInputElement).value;
  close();
  setHover(null);
  tip.remove();
  map.getSource<GeoJSONSource>("tracts")!.setData((unit === "town" ? townData : data) as MapData);
  setYear(year);
  restyle();
});

// ---- Map ----
const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/positron",
  center: [-71.06, 42.36],
  zoom: 9,
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "tip", offset: 14 });

const placeName = ({ properties: p }: Shown) => `${p.town}, ${COUNTY[p.county]} Co.`;
const tractNo = ({ properties: { geoid: g } }: Shown) => `Tract ${+g.slice(5, 9)}${g.slice(9) === "00" ? "" : "." + g.slice(9)}`;
// Town features (townsOf) carry their tract count instead of a tract number.
const subName = (f: Shown) => (f.properties.tracts ? `Average of ${f.properties.tracts} tract${f.properties.tracts > 1 ? "s" : ""}` : tractNo(f));
// Metric description for tooltip and legend; town ACS values are not town medians (townsOf), so say what they are.
const metricLong = () =>
  unit === "town" && METRICS[metric].acs
    ? "Household-weighted mean of tract values: " + METRICS[metric].long
    : METRICS[metric].long + (unit === "town" ? " · town averages" : "");

type Collection<P> = { type: "FeatureCollection"; features: Feature<P>[] };
const [data, housing, shapes]: [Collection<Tract>, { residents: Record<string, [number, number]> }, Collection<TownShape>, unknown] =
  await Promise.all([
    fetch("data/lai_tracts.geojson").then(r => r.json()),
    fetch("data/housing_2026.json").then(r => r.json()),
    fetch("data/towns.geojson").then(r => r.json()),
    map.once("load"),
  ]).catch(err => {
    $("legend").textContent = "Couldn't load map data. Reload to try again.";
    throw err;
  });
// Map source in town view; only geometry, ids and regions matter there, values come from feature state.
const townData: Collection<Place> = { type: "FeatureCollection", features: townsOf(data.features, shapes.features) };
// 2026: current residents' costs, growing at each tract's own ACS rate, matching LAI's own housing measure.
// Boston region only: the factors are Boston-metro ones.
const boston = data.features.filter(f => f.properties.region === BOSTON);
const lai: Record<string, Feature<Tract>[]> = { 2016: data.features, 2026: convert(boston, TO_2026, housing.residents) };
setYear("2016");

// Swap in the region's tracts in LAI's dollars or estimated 2026 dollars; unit costs are re-derived from them.
function setYear(mode: string) {
  year = mode;
  for (const i of $("year").querySelectorAll("input")) i.disabled = region !== BOSTON && i.value !== "2016";
  const tracts = lai[mode].filter(f => region === "all" || f.properties.region === region);
  features = unit === "town" ? townsOf(tracts, shapes.features) : tracts;
  incF = mode === "2016" ? 1 : TO_2026.inc;
  yrTag = mode === "2016" ? "" : " · est. 2026 $";
  for (const f of features) byId.set(f.properties.geoid, f);
  // Per-car/per-mile costs are LAI-wide, but small regions lack some income groups (Worcester has no group 5),
  // so take them from the whole view; trip-cost medians stay regional.
  costs = { binCost: deriveCosts(lai[mode]).binCost, tripCost: deriveCosts(tracts).tripCost };
  hhLabels();
}

const regionFilter = (r: number | "all"): FilterSpecification => (r === "all" ? true : ["==", ["get", "region"], r]);
function setRegion(r: number | "all") {
  region = r;
  const url = new URL(location.href);
  if (r === BOSTON) url.searchParams.delete("region");
  else url.searchParams.set("region", String(r));
  history.replaceState(null, "", url);
  if (r !== BOSTON && year !== "2016") $("year").querySelector<HTMLInputElement>("[value='2016']")!.checked = true;
  setYear(r === BOSTON ? year : "2016");
  for (const id of ["fill", "edges", "side", "base"]) map.setFilter(id, regionFilter(r));
  for (const id of ["gateway-fill", "gateway-casing", "gateway"]) map.setFilter(id, gatewayFilter(r));
  map.setFilter("area", ["==", ["get", "region"], r]);
  if (selected && r !== "all" && selected.properties.region !== r) close();
  else reselect();
  map.fitBounds(boundsOf(features), { padding: 24 });
  restyle();
}

// Tracts go under the basemap's labels so place names stay readable.
const beforeLabels = map.getStyle().layers.find(l => l.type === "symbol")?.id;
map.addSource("tracts", { type: "geojson", data: data as MapData, promoteId: "geoid" });
map.addLayer(
  {
    id: "fill",
    type: "fill",
    source: "tracts",
    filter: regionFilter(region),
    paint: {
      "fill-color": COLORS[0],
      "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.95, 0.78],
    },
  },
  beforeLabels,
);
map.addLayer(
  {
    id: "edges",
    type: "line",
    source: "tracts",
    filter: regionFilter(region),
    paint: { "line-color": "#1e2721", "line-width": 0.4, "line-opacity": 0.15 },
  },
  beforeLabels,
);
// Raised-slab look: a copy of the tracts shifted down-left shows as the slab's side; an opaque copy in the
// basemap's background color hides the rest of it under the translucent fill.
for (const [id, paint] of [
  ["side", { "fill-color": "#a3a39e", "fill-translate": [-4, 4] }],
  ["base", { "fill-color": map.getPaintProperty("background", "background-color") }],
] as [string, FillLayerSpecification["paint"]][])
  map.addLayer({ id, type: "fill", source: "tracts", filter: regionFilter(region), paint }, "fill");
// Selection sits above everything (labels included); white halo keeps it visible on dark fills.
const none: FilterSpecification = ["==", ["get", "geoid"], ""];
const join = { "line-join": "round", "line-cap": "round" } as const;
map.addLayer({
  id: "selected-halo",
  type: "line",
  source: "tracts",
  filter: none,
  layout: join,
  paint: { "line-color": "#fff", "line-width": 6 },
});
map.addLayer({
  id: "selected",
  type: "line",
  source: "tracts",
  filter: none,
  layout: join,
  paint: { "line-color": "#1e2721", "line-width": 2.5 },
});
// Road layers (roads, rail, road names) in the OpenMapTiles schema. Lines are lifted above the tract fill so they read when on.
const isRoad = (l: LayerSpecification) => "source-layer" in l && ["transportation", "transportation_name"].includes(l["source-layer"]!);
const setVisible = (ids: string[], on: boolean) => {
  for (const id of ids) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
};
const roadLayers = map.getStyle().layers.filter(isRoad);
for (const l of roadLayers) if (l.type === "line") map.moveLayer(l.id, beforeLabels);
setVisible(
  roadLayers.map(l => l.id),
  false,
);
$("roads").addEventListener("change", e =>
  setVisible(
    roadLayers.map(l => l.id),
    (e.target as HTMLInputElement).checked,
  ),
);
// GeoJSON URLs load in the worker, so they must be absolute.
const dataUrl = (file: string) => new URL(`data/${file}`, location.href).href;

// MBTA rail (fetch_transit.ts), above roads, under labels. Official line colors; commuter rail drawn thinner, underneath.
const LINE_COLORS = { RED: "#da291c", ORANGE: "#ed8b00", BLUE: "#003da5", GREEN: "#00843d", CR: "#80276c" };
const isCR: ExpressionSpecification = ["==", ["get", "line"], "CR"];
map.addSource("transit", { type: "geojson", data: dataUrl("mbta_lines.geojson") });
const transitLayout: LineLayerSpecification["layout"] = { ...join, visibility: "none", "line-sort-key": ["case", isCR, 0, 1] };
map.addLayer(
  {
    id: "transit-casing",
    type: "line",
    source: "transit",
    layout: transitLayout,
    paint: { "line-color": "#fff", "line-width": ["case", isCR, 3.5, 5] },
  },
  beforeLabels,
);
map.addLayer(
  {
    id: "transit",
    type: "line",
    source: "transit",
    layout: transitLayout,
    paint: {
      "line-color": ["match", ["get", "line"], ...(Object.entries(LINE_COLORS).flat() as [string, string, ...string[]]), "#666"],
      "line-width": ["case", isCR, 1.5, 3],
    },
  },
  beforeLabels,
);
$("transit").addEventListener("change", e => setVisible(["transit-casing", "transit"], (e.target as HTMLInputElement).checked));

// Gateway Cities (fetch_towns.ts): dashed city outlines above tracts and rail, under labels.
map.addSource("gateway", { type: "geojson", data: dataUrl("gateway_cities.geojson"), promoteId: "name" });
// Gateway city names match tract `town`s, so a city belongs to the region whose tracts carry its name.
const gatewayFilter = (r: number | "all"): FilterSpecification =>
  r === "all" ? true : ["in", ["get", "name"], ["literal", [...new Set(data.features.filter(f => f.properties.region === r).map(f => f.properties.town))]]];
// Invisible until hovered; lightly tints the hovered city when zoomed out (see CITY_ZOOM).
map.addLayer(
  {
    id: "gateway-fill",
    type: "fill",
    source: "gateway",
    filter: gatewayFilter(region),
    layout: { visibility: "none" },
    paint: {
      "fill-color": "#1f5f8b",
      "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.4, 0],
    },
  },
  beforeLabels,
);
map.addLayer(
  {
    id: "gateway-casing",
    type: "line",
    source: "gateway",
    filter: gatewayFilter(region),
    layout: { ...join, visibility: "none" },
    paint: { "line-color": "#fff", "line-width": 5 },
  },
  beforeLabels,
);
map.addLayer(
  {
    id: "gateway",
    type: "line",
    source: "gateway",
    filter: gatewayFilter(region),
    layout: { ...join, visibility: "none" },
    paint: { "line-color": "#1f5f8b", "line-width": 2.5, "line-dasharray": [2, 1] },
  },
  beforeLabels,
);
$("gateway").addEventListener("change", e =>
  setVisible(["gateway-fill", "gateway-casing", "gateway"], (e.target as HTMLInputElement).checked),
);

// Data area outline (fetch_area.ts): outer edge of the selected region's LAI tracts (or the state for "all").
map.addSource("area", { type: "geojson", data: dataUrl("study_area.geojson") });
map.addLayer(
  {
    id: "area",
    type: "line",
    source: "area",
    filter: ["==", ["get", "region"], region],
    layout: join,
    paint: { "line-color": "#888", "line-width": 1, "line-opacity": 0.9 },
  },
  beforeLabels,
);

function boundsOf(fs: Shown[]) {
  const b = new maplibregl.LngLatBounds();
  for (const f of fs) {
    const polys = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as [number, number][][][];
    for (const poly of polys) for (const pt of poly[0]) b.extend(pt);
  }
  return b;
}
const bounds = boundsOf(data.features);
map.fitBounds(bounds, { padding: 24, duration: 0 });
// Keep the view near the state: pan limited to the data extent plus a margin, zoom out at most 1.5 levels past the fit.
// Margin must cover the zoom-out: bounds 3x the extent ≈ 2^1.58, so maxBounds doesn't clamp before minZoom does.
const [w, s, e, n] = bounds.toArray().flat(),
  dx = e - w,
  dy = n - s;
map.setMaxBounds([
  [w - dx, s - dy],
  [e + dx, n + dy],
]);
map.setMinZoom(map.getZoom() - 1.5);
map.fitBounds(boundsOf(features), { padding: 24, duration: 0 });

const setHover = (id: string | null) => {
  if (hovered === id) return;
  if (hovered) map.setFeatureState({ source: "tracts", id: hovered }, { hover: false });
  hovered = id;
  if (id) map.setFeatureState({ source: "tracts", id }, { hover: true });
};
// Below this zoom, with Gateway Cities on, hovering inside a city shows the city instead of the tract.
const CITY_ZOOM = 11;
let hoveredCity: string | null = null;
const setCityHover = (name: string | null) => {
  if (hoveredCity === name) return;
  if (hoveredCity) map.setFeatureState({ source: "gateway", id: hoveredCity }, { hover: false });
  hoveredCity = name;
  if (name) map.setFeatureState({ source: "gateway", id: name }, { hover: true });
};
map.on("mousemove", "fill", e => {
  map.getCanvas().style.cursor = "pointer";
  const city = $<HTMLInputElement>("gateway").checked && map.getZoom() < CITY_ZOOM && map.queryRenderedFeatures(e.point, { layers: ["gateway-fill"] })[0];
  if (city) {
    setHover(null);
    setCityHover(city.properties.name);
    tip.setLngLat(e.lngLat).setHTML(`<b>${city.properties.name}</b> <span class="sub">Gateway City</span>`).addTo(map);
    return;
  }
  setCityHover(null);
  const f = byId.get(e.features![0].properties.geoid)!;
  setHover(f.properties.geoid);
  const v = metricValue(f.properties, profile, metric);
  tip
    .setLngLat(e.lngLat)
    .setHTML(`<b>${placeName(f)}</b> <span class="sub">${subName(f)}</span><br>${metricLong()}:
    <span class="num">${v === null ? "no data" : METRICS[metric].fmt(v)}</span>`)
    .addTo(map);
});
map.on("mouseleave", "fill", () => {
  setHover(null);
  setCityHover(null);
  map.getCanvas().style.cursor = "";
  tip.remove();
});
map.on("click", "fill", e => select(byId.get(e.features![0].properties.geoid)!));
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && selected) close();
});

restyle();
for (const el of controls) el.inert = false;

// ---- Choropleth: 7 equal-count classes of the current metric for the current household ----
function restyle() {
  const vals: number[] = [];
  for (const f of features) {
    const v = metricValue(f.properties, profile, metric);
    if (v !== null) vals.push(v);
    map.setFeatureState({ source: "tracts", id: f.properties.geoid }, { v });
  }
  vals.sort((a, b) => a - b);
  // step needs strictly increasing stops; ties (e.g. many 0-car tracts) collapse classes.
  const breaks = [...new Set([1, 2, 3, 4, 5, 6].map(k => vals[Math.floor((vals.length * k) / 7)]))];
  // Tracts without data (null state) are grey.
  map.setPaintProperty("fill", "fill-color", [
    "case",
    ["!=", ["typeof", ["feature-state", "v"]], "number"],
    "#ccc",
    ["step", ["feature-state", "v"], COLORS[0], ...breaks.flatMap((b, i) => [b, COLORS[i + 1]])],
  ]);

  const m = METRICS[metric];
  const n = breaks.length;
  const yr = !["autos", "vmt"].includes(metric) ? yrTag : "";
  $("legend").innerHTML =
    `<div class="legend-title">${metricLong()}${yr}</div>` +
    `<div class="legend-bar">${COLORS.slice(0, n + 1)
      .map(c => `<i style="background:${c}"></i>`)
      .join("")}</div>` +
    `<div class="legend-ticks num">${breaks.map(b => `<span>${m.fmt(b)}</span>`).join("")}</div>`;
  $("legend").style.setProperty("--n", String(n + 1));
}

// ---- Detail panel ----
function select(f: Shown) {
  selected = f;
  for (const id of ["selected-halo", "selected"]) map.setFilter(id, ["==", ["get", "geoid"], f.properties.geoid]);
  const row = f.properties.p[profile];
  const b = baseline(row);
  state = {
    base: { ...b, trips: row[R.TRIPS] },
    inc: b.inc,
    hmo: row[R.HMO],
    autos: b.autos,
    vmt: b.vmt,
    trips: row[R.TRIPS],
    link: true,
    tripCost: row[R.TRIPS] > 0 ? row[R.CTRANSIT] / row[R.TRIPS] : costs.tripCost[profile],
    milesPerCar: b.autos > 0 ? b.vmt / b.autos : null,
  };
  renderPanel();
}

function close() {
  selected = state = null;
  for (const id of ["selected-halo", "selected"]) map.setFilter(id, none);
  $("panel").hidden = true;
}

// Panel controls are re-rendered with the panel, so listen once on the panel itself.
$("panel").addEventListener("input", ({ target }) => {
  const t = target as HTMLInputElement,
    s = state!,
    k = t.id as Slider | "link";
  if (k === "link") {
    s.link = t.checked;
    return;
  }
  s[k] = +t.value;
  s.touched = true;
  if (k === "autos" && s.link && s.milesPerCar !== null) s.vmt = s.autos * s.milesPerCar;
  if (k === "vmt" && s.autos > 0) s.milesPerCar = s.vmt / s.autos;
  update();
});
$("panel").addEventListener("click", e => {
  const id = (e.target as Element).closest("button")?.id;
  if (id === "reset") select(selected!);
  else if (id === "close") close();
});

function slider(key: Slider, label: string, min: number, max: number, step: number) {
  return `<div class="slider">
    <div class="slider-top"><label for="${key}">${label}</label><span class="num" id="${key}-v"></span></div>
    <div class="track"><input type="range" id="${key}" min="${min}" max="${max}" step="${step}" value="${state![key]}"><span class="orig" id="${key}-o" hidden></span></div>
    <div class="slider-base"><span id="${key}-b"></span><span class="num" id="${key}-c"></span></div></div>`;
}

function renderPanel() {
  const s = state!,
    f = selected!,
    panel = $("panel");
  const mhi = f.properties.mhi,
    sliders = has("inc") || has("h") || has("t");
  panel.hidden = false;
  panel.innerHTML = `
    <header class="panel-head">
      <div><h2>${placeName(f)}</h2>
        <div class="sub">${subName(f)}${unit === "town" ? "" : " · GEOID " + f.properties.geoid}${METRICS[metric].acs ? "" : " · " + PROFILES[profile].name}${yrTag}</div></div>
      <button class="icon" id="close" aria-label="Close panel"><i data-lucide="x"></i></button>
    </header>
    <div id="bars"></div>
    ${
      metric === "mhi"
        ? `<div class="card"><h3><i data-lucide="house"></i> ${unit === "town" ? "Town" : "Tract"} income</h3>
      <p class="sub">${unit === "town" ? "Household-weighted average of its tracts' median household incomes" : "Median household income"} (ACS 2012–16 5-year${yrTag ? ", scaled to 2026 by Greater Boston income growth" : ", 2016 $"}): <b class="num">${mhi !== null && mhi > 0 ? usd(mhi) : "no data"}</b></p></div>`
        : ""
    }
    ${
      METRICS[metric].med !== undefined
        ? (([
            rent,
            own,
            all,
          ]) => `<div class="card"><h3><i data-lucide="house"></i> ${unit === "town" ? "Town" : "Tract"} housing costs, $/month</h3>
      <p class="sub">${unit === "town" ? "Household-weighted average of its tracts' medians" : "Medians"} (ACS 2012–16 5-year${yrTag ? ", scaled to 2026 by this tract's ACS rent and owner-cost growth" : ", 2016 $"}):
      rent <b class="num">${rent ? usd(rent) : "no data"}</b> · owners with a mortgage <b class="num">${own ? usd(own) : "no data"}</b> ·
      all homes <b class="num">${all ? usd(all) : "no data"}</b></p></div>`)(f.properties.med)
        : ""
    }
    ${
      has("inc") || has("h")
        ? `<div class="card"><h3><i data-lucide="house"></i> Household</h3>
      ${has("inc") ? slider("inc", "Income, $/yr", 5000, Math.max(250000, s.base.inc * 2), 1000) : ""}
      ${has("h") ? slider("hmo", "Housing cost, $/month", 0, Math.max(6000, Math.ceil((s.hmo * 2) / 100) * 100), 25) : ""}
    </div>`
        : ""
    }
    ${
      has("t")
        ? `<div class="card"><h3><i data-lucide="car"></i> Travel</h3>
      ${slider("autos", "Cars per household", 0, 4, 0.05)}
      ${slider("vmt", "Miles driven per household, /yr", 0, 60000, 250)}
      <label class="toggle"><input type="checkbox" id="link" ${s.link ? "checked" : ""} ${s.milesPerCar === null ? "disabled" : ""}>
        Keep miles per car fixed when cars change</label>
      ${slider("trips", "Transit trips per household, /yr", 0, Math.max(1500, Math.ceil((s.trips * 2) / 100) * 100), 10)}
    </div>`
        : ""
    }
    ${sliders ? `<button class="btn" id="reset"><i data-lucide="rotate-ccw"></i> Reset to model values</button>` : ""}
    <div id="table"></div>
    ${
      sliders
        ? `<p class="note">${
            has("t")
              ? `T = cars × cost per car + miles × cost per mile + transit trips × cost per trip.
      Costs per car and per mile follow LAI's income bins; cost per trip is this ${unit}'s modeled average.`
              : ""
          }
      Sliders change a household's behavior in this place; they do not predict what policy would cause.
      <a href="methodology.html#browser">How this is computed</a></p>`
        : ""
    }`;
  drawIcons(panel);
  update();
}

function update() {
  const s = state!,
    r = compute(s, costs.binCost, incF);
  const b = compute(
    { ...s, inc: s.base.inc, hmo: s.base.h / 12, autos: s.base.autos, vmt: s.base.vmt, trips: s.base.trips },
    costs.binCost,
    incF,
  );
  const H = has("h"),
    T = has("t");
  const show = (k: Slider, txt: string, base: number, baseTxt: string, changed: boolean, cost?: number, tip?: string) => {
    const el = $<HTMLInputElement>(k);
    if (!el) return;
    el.value = String(s[k]);
    const v = $(k + "-v");
    v.textContent = txt;
    v.classList.toggle("changed", changed);
    // Marker at the model value; the offset keeps it centered under where the 16px thumb sat.
    const f = Math.min(1, Math.max(0, (base - +el.min) / (+el.max - +el.min))),
      o = $(k + "-o");
    o.hidden = !changed;
    o.style.left = `calc(${f * 100}% + ${(0.5 - f) * 16}px)`;
    $(k + "-b").textContent = "model: " + baseTxt;
    const c = $(k + "-c");
    c.textContent = cost === undefined ? "" : usd(cost) + "/yr";
    c.dataset.tip = tip ?? "";
    c.setAttribute("aria-description", tip ?? "");
  };
  show("inc", usd(s.inc), s.base.inc, usd(s.base.inc), Math.abs(s.inc - s.base.inc) >= 1);
  show("hmo", usd(s.hmo), s.base.h / 12, usd(s.base.h / 12), Math.abs(s.hmo * 12 - s.base.h) >= 12);
  show(
    "autos",
    s.autos.toFixed(2),
    s.base.autos,
    s.base.autos.toFixed(2),
    Math.abs(s.autos - s.base.autos) >= 0.005,
    r.own,
    `${s.autos.toFixed(2)} cars × ${usd(r.c.auto)} per car per year (LAI cost for this income bin)`,
  );
  show(
    "vmt",
    Math.round(s.vmt).toLocaleString(),
    s.base.vmt,
    Math.round(s.base.vmt).toLocaleString(),
    Math.abs(s.vmt - s.base.vmt) >= 1,
    r.drive,
    `${Math.round(s.vmt).toLocaleString()} miles × $${r.c.mile.toFixed(3)} per mile (LAI cost for this income bin)`,
  );
  show(
    "trips",
    Math.round(s.trips).toLocaleString(),
    s.base.trips,
    Math.round(s.base.trips).toLocaleString(),
    Math.abs(s.trips - s.base.trips) >= 1,
    r.transit,
    `${Math.round(s.trips).toLocaleString()} trips × $${s.tripCost.toFixed(2)} per trip (this ${unit}'s modeled average)`,
  );
  // Share of income spent on the parts this metric covers; benchmarks are CNT's 45% H+T, 30% H, 15% T.
  const part = (x: Costs) => (H ? x.h : 0) + (T ? x.t : 0);
  const bench = H && T ? 45 : H ? 30 : 15,
    what = H && T ? "H+T" : H ? "housing" : "transportation";
  const share = (x: Costs) => (part(x) / x.inc) * 100;
  const scale = Math.max(100, share(b) + 5, share(r) + 5); // shared % of income at the right edge, so both bars line up
  const at = (v: number) => (v / scale) * 100;
  const bar = (x: Costs, label: string) => {
    const w = (v: number) => at((v / x.inc) * 100);
    let left = 0;
    const seg = (v: number, cls: string) => {
      const html = `<span class="${cls}" style="left:${left}%;width:${w(v)}%"></span>`;
      left += w(v);
      return html;
    };
    return `<div class="bar-row"><span>${label}</span>
      <div class="bar">${H ? seg(x.h, "house") : ""}${T && H ? seg(x.t, "trans") : T ? seg(x.own, "own") + seg(x.drive, "drive") + seg(x.transit, "transit") : ""}
      <span class="tick" style="left:${at(bench)}%"></span><span class="tick" style="left:${at(100)}%"></span></div>
      <b class="num ${share(x) >= bench ? "over" : ""}">${pct(share(x))}</b></div>`;
  };
  $("bars").innerHTML = !has("pct")
    ? ""
    : `<div class="bars">${bar(b, "Model")}<div class="${s.touched ? "" : "idle"}">${bar(r, "Custom")}</div>
    <div class="bar-row"><span></span><div class="ticks"><b style="left:${at(bench)}%">${bench}%</b><b style="left:${at(100)}%">100%</b></div><span></span></div>
    <div class="keys">${H ? `<span><i class="house"></i>Housing</span>` : ""}${T && H ? `<span><i class="trans"></i>Transportation</span>` : T ? `<span><i class="own"></i>Owning cars</span><span><i class="drive"></i>Driving</span><span><i class="transit"></i>Transit</span>` : ""}</div>
    <div class="sub">Share of income spent on ${what}</div></div>`;

  const row = (name: string, bv: number, sv: number, f = usd) => `<tr><td>${name}</td><td class="num">${f(bv)}</td><td class="num">${f(sv)}</td>
    <td class="num ${Math.abs(sv - bv) < 0.5 ? "" : sv > bv ? "up" : "down"}">${sv - bv >= 0 ? "+" : "−"}${f(Math.abs(sv - bv))}</td></tr>`;
  $("table").innerHTML =
    !H && !T
      ? ""
      : `<table>
    <thead><tr><th>Per year</th><th>Model</th><th>Scenario</th><th>Change</th></tr></thead>
    <tbody>
    ${H ? row("Housing", b.h, r.h) : ""}
    ${
      T
        ? row("Owning cars", b.own, r.own) +
          row("Driving", b.drive, r.drive) +
          row("Transit", b.transit, r.transit) +
          `<tr class="sum"><td colspan="4"></td></tr>` +
          row("Transportation (T)", b.t, r.t)
        : ""
    }
    ${H && T ? row("H + T", b.h + b.t, r.h + r.t) : ""}
    ${has("pct") ? row(`${H && T ? "H + T" : H ? "Housing" : "T"}, % of income`, (part(b) / b.inc) * 100, (part(r) / r.inc) * 100, pct) : ""}
    </tbody></table>
    ${T ? `<div class="sub">Unit costs: ${usd(r.c.auto)} per car per year · $${r.c.mile.toFixed(3)} per mile · $${s.tripCost.toFixed(2)} per transit trip</div>` : ""}`;
}
