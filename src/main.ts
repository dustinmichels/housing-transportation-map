import { BookOpen, Briefcase, Car, ChartLine, ExternalLink, House, RotateCcw, ShoppingBag, X, createIcons } from "lucide";
import * as maplibregl from "maplibre-gl";
import type {
  ExpressionSpecification,
  FillLayerSpecification,
  FilterSpecification,
  GeoJSONSource,
  LayerSpecification,
  LineLayerSpecification,
} from "maplibre-gl";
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
  baseline,
  compute,
  deriveCosts,
  metricValue,
  townsOf,
} from "./model.ts";

// A tract, or a town (townsOf) carrying its tract count, or the GEOID of the tract it shares.
type Shown = Feature<Place & { tracts?: number; shares?: string }>;
type Slider = "inc" | "hmo" | "autos" | "vmt" | "trips";
type State = Record<Slider, number> & {
  base: Baseline & { trips: number };
  tripCost: number;
  touched?: boolean;
};
type MapData = Parameters<GeoJSONSource["setData"]>[0];

const drawIcons = (root: Element | Document) =>
  createIcons({ icons: { BookOpen, Briefcase, Car, ChartLine, ExternalLink, House, RotateCcw, ShoppingBag, X }, root });
drawIcons(document);
// Loaded once, kept for later mounts; app.ts also calls it to fetch ahead of a tab switch.
let loading: Promise<[Collection<Tract>, Collection<TownShape>]> | undefined;
export const preload = (): Promise<[Collection<Tract>, Collection<TownShape>]> =>
  (loading ??= Promise.all([fetch("data/lai_tracts.geojson").then(r => r.json()), fetch("data/towns.geojson").then(r => r.json())]));
type Collection<P> = { type: "FeatureCollection"; features: Feature<P>[] };

const COLORS = ["#f7f4e9", "#f1dfb8", "#e8c088", "#d9985f", "#c0703f", "#9c4b2a", "#6e2f1b"];
// Every id passed is in index.html or the rendered panel; update() checks the panel ones that may be absent.
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const usd = (v: number) => "$" + Math.round(v).toLocaleString();
const pct = (v: number) => v.toFixed(1) + "%";
export async function mount(map: maplibregl.Map, signal: AbortSignal) {
  // Which detail-panel parts the current metric shows (METRICS[].show).
  const has = (k: string) => METRICS[metric].show.includes(k);

  let features!: Shown[],
    costs!: { binCost: BinCost; tripCost: number[] },
    selected: Shown | null = null,
    state: State | null = null,
    hovered: string | null = null;
  // ?metric= and ?region= keep the view on reload and across the data-source tabs; unknown values fall back to the defaults.
  const query = new URLSearchParams(location.search);
  const qMetric = query.get("metric") ?? "";
  const qRegion = query.get("region");
  let profile = 0,
    metric = Object.hasOwn(METRICS, qMetric) ? qMetric : "ht",
    unit = "tract"; // "tract" or "town": what the map colors
  // ?region= is a REGIONS code or "all".
  let region: number | "all" = qRegion === "all" ? "all" : (REGIONS.find(([v]) => String(v) === qRegion)?.[0] ?? BOSTON);
  // Tab links carry the live query so switching data source keeps the view.
  const tabs = document.querySelectorAll<HTMLAnchorElement>(".tabs a");
  function setParam(k: string, v: string | null) {
    const url = new URL(location.href);
    if (v === null) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
    history.replaceState(null, "", url);
    for (const a of tabs) a.search = url.search;
  }
  setParam("metric", metric === "ht" ? null : metric);
  setParam("region", region === BOSTON ? null : String(region));
  const byId = new Map<string, Shown>();
  // Re-open the panel on the current view's copy of the selected tract.
  const reselect = () => {
    if (selected) select(byId.get(selected.properties.geoid)!);
  };

  // Controls act on data that loads below; keep them inert until then. Links and text stay usable.
  const controls = document.querySelectorAll<HTMLElement>("#metrics, #profiles, .map-toggles");
  for (const el of controls) el.inert = true;
  signal.addEventListener("abort", () => {
    for (const el of controls) el.inert = false;
  });

  // ---- Sidebar menu ----
  const hhOpt = (i: number) => `
    <label class="opt">
      <input type="radio" name="profile" value="${i}" ${i === profile ? "checked" : ""}>
      <span class="opt-text"><b>${PROFILES[i].name}</b><small>${PROFILES[i].detail}</small></span>
      <span class="opt-inc num" id="inc-${i}"></span>
    </label>`;
  $("profiles").innerHTML = PROFILES.map((_, i) => hhOpt(i)).join("");
  // LAI fixes each profile's income region-wide, so any tract in the region shows it.
  const incOf = (i: number) => (region === "all" ? "varies" : usd(features[0].properties.p[i][R.INC]));
  function hhLabels() {
    PROFILES.forEach((_, i) => ($(`inc-${i}`).textContent = incOf(i)));
    const name = REGIONS.find(([v]) => v === region)?.[1];
    $("ami-note").textContent = `AMI: median household income for ${name ?? "each tract's region"} (LAI metro or county).`;
  }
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
  $("profiles").addEventListener(
    "change",
    e => {
      profile = +(e.target as HTMLInputElement).value;
      restyle();
      reselect();
    },
    { signal },
  );
  // Sync the "Other" label and household radios with `metric`.
  function showMetric() {
    $("other-name").textContent = `${$<HTMLSelectElement>("other").value ? METRICS[metric].label : "Select other"} ▾`;
    // Tract ACS values (income, home-cost medians) are not tied to a household profile.
    for (const r of $("profiles").querySelectorAll("input")) r.disabled = !!METRICS[metric].acs;
  }
  if (!CHIPS.includes(metric)) $<HTMLSelectElement>("other").value = metric;
  showMetric();
  $("metrics").addEventListener(
    "change",
    e => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      metric = t.value;
      setParam("metric", metric === "ht" ? null : metric);
      // Chips and dropdown are one choice: picking one clears the other.
      if (t.id === "other") for (const r of $("metrics").querySelectorAll("input")) r.checked = false;
      else $<HTMLSelectElement>("other").value = "";
      showMetric();
      restyle();
      if (selected) renderPanel();
    },
    { signal },
  );
  $("region").innerHTML = [...REGIONS, ["all", "All Massachusetts"]].map(([v, name]) => `<option value="${v}">${name}</option>`).join("");
  $<HTMLSelectElement>("region").value = String(region);
  $("region").addEventListener(
    "change",
    e => {
      const v = (e.target as HTMLSelectElement).value;
      setRegion(v === "all" ? "all" : +v);
    },
    { signal },
  );
  $("unit").addEventListener(
    "change",
    e => {
      unit = (e.target as HTMLInputElement).value;
      close();
      setHover(null);
      tip.remove();
      map.getSource<GeoJSONSource>("tracts")!.setData((unit === "town" ? townData : data) as MapData);
      setView();
      restyle();
    },
    { signal },
  );

  // ---- Map ----
  const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "tip", offset: 14 });

  const placeName = ({ properties: p }: Shown) => `${p.town}, ${COUNTY[p.county]} Co.`;
  const tractNo = (g: string) => `Tract ${+g.slice(5, 9)}${g.slice(9) === "00" ? "" : "." + g.slice(9)}`;
  // Town features (townsOf) carry their tract count instead of a tract number.
  const subName = ({ properties: p }: Shown) =>
    p.shares
      ? `Shares ${data.features.find(f => f.properties.geoid === p.shares)!.properties.town}'s ${tractNo(p.shares)}`
      : p.tracts
        ? `Average of ${p.tracts} tract${p.tracts > 1 ? "s" : ""}`
        : tractNo(p.geoid);
  // Metric description for tooltip and legend; town ACS values are not town medians (townsOf), so say what they are.
  const metricLong = () =>
    unit === "town" && METRICS[metric].acs
      ? "Household-weighted mean of tract values: " + METRICS[metric].long
      : METRICS[metric].long + (unit === "town" ? " · town averages" : "");

  const [data, shapes] = await preload().catch(err => {
    $("legend").textContent = "Couldn't load map data. Reload to try again.";
    throw err;
  });
  if (signal.aborted) return;
  // Map source in town view; only geometry, ids and regions matter there, values come from feature state.
  const townData: Collection<Place> = { type: "FeatureCollection", features: townsOf(data.features, shapes.features) };
  // Per-car/per-mile costs are LAI-wide, but small regions lack some income groups (Worcester has no group 5),
  // so take them from the whole state; trip-cost medians stay regional.
  const { binCost } = deriveCosts(data.features);
  setView();

  // Swap in the region's tracts, or their towns; trip-cost medians are re-derived from them.
  function setView() {
    const tracts = data.features.filter(f => region === "all" || f.properties.region === region);
    features = unit === "town" ? townsOf(tracts, shapes.features) : tracts;
    for (const f of features) byId.set(f.properties.geoid, f);
    costs = { binCost, tripCost: deriveCosts(tracts).tripCost };
    hhLabels();
  }

  const regionFilter = (r: number | "all"): FilterSpecification => (r === "all" ? true : ["==", ["get", "region"], r]);
  function setRegion(r: number | "all") {
    region = r;
    setParam("region", r === BOSTON ? null : String(r));
    setView();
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
  $("roads").addEventListener(
    "change",
    e =>
      setVisible(
        roadLayers.map(l => l.id),
        (e.target as HTMLInputElement).checked,
      ),
    { signal },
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
  $("transit").addEventListener("change", e => setVisible(["transit-casing", "transit"], (e.target as HTMLInputElement).checked), {
    signal,
  });

  // Gateway Cities (fetch_towns.ts): glowing city outlines above tracts and rail, under labels.
  map.addSource("gateway", { type: "geojson", data: dataUrl("gateway_cities.geojson"), promoteId: "name" });
  // Gateway city names match tract `town`s, so a city belongs to the region whose tracts carry its name.
  const gatewayFilter = (r: number | "all"): FilterSpecification =>
    r === "all"
      ? true
      : [
          "in",
          ["get", "name"],
          ["literal", [...new Set(data.features.filter(f => f.properties.region === r).map(f => f.properties.town))]],
        ];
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
      // Wide blurred halo under the core line reads as a glow.
      paint: { "line-color": "#4fa3d9", "line-width": 10, "line-blur": 6, "line-opacity": 0.7 },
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
      paint: { "line-color": "#1f5f8b", "line-width": 1.5 },
    },
    beforeLabels,
  );
  $("gateway").addEventListener(
    "change",
    e => setVisible(["gateway-fill", "gateway-casing", "gateway"], (e.target as HTMLInputElement).checked),
    { signal },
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
  const subs = [
    map.on("mousemove", "fill", e => {
      map.getCanvas().style.cursor = "pointer";
      const city =
        $<HTMLInputElement>("gateway").checked &&
        map.getZoom() < CITY_ZOOM &&
        map.queryRenderedFeatures(e.point, { layers: ["gateway-fill"] })[0];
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
    }),
    map.on("mouseleave", "fill", () => {
      setHover(null);
      setCityHover(null);
      map.getCanvas().style.cursor = "";
      tip.remove();
    }),
    map.on("click", "fill", e => select(byId.get(e.features![0].properties.geoid)!)),
  ];
  signal.addEventListener("abort", () => {
    tip.remove();
    for (const s of subs) s.unsubscribe();
  });
  document.addEventListener(
    "keydown",
    e => {
      if (e.key === "Escape" && selected) close();
    },
    { signal },
  );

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
    $("legend").innerHTML =
      `<div class="legend-title">${metricLong()}</div>` +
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
      tripCost: row[R.TRIPS] > 0 ? row[R.CTRANSIT] / row[R.TRIPS] : costs.tripCost[profile],
    };
    renderPanel();
  }

  function close() {
    selected = state = null;
    for (const id of ["selected-halo", "selected"]) map.setFilter(id, none);
    $("panel").hidden = true;
  }

  // Panel controls are re-rendered with the panel, so listen once on the panel itself.
  $("panel").addEventListener(
    "input",
    ({ target }) => {
      const t = target as HTMLInputElement,
        s = state!,
        k = t.id as Slider;
      s[k] = +t.value;
      s.touched = true;
      $("reset").hidden = false; // input only fires from sliders, so the reset button exists
      update();
    },
    { signal },
  );
  $("panel").addEventListener(
    "click",
    e => {
      const id = (e.target as Element).closest("button")?.id;
      if (id === "reset") select(selected!);
      else if (id === "close") close();
    },
    { signal },
  );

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
          <div class="sub">${subName(f)} · ${f.properties.hh.toLocaleString("en-US")} households${METRICS[metric].acs ? "" : " · " + PROFILES[profile].name}</div></div>
        <button class="icon" id="close" aria-label="Close panel"><i data-lucide="x"></i></button>
      </header>
      <div id="bars"></div>
      ${
        metric === "mhi"
          ? `<div class="card"><h3><i data-lucide="house"></i> ${unit === "town" ? "Town" : "Tract"} income</h3>
        <p class="sub">${unit === "town" ? "Household-weighted average of its tracts' median household incomes" : "Median household income"} (ACS 2012–16 5-year, 2016 $): <b class="num">${mhi !== null && mhi > 0 ? usd(mhi) : "no data"}</b></p></div>`
          : ""
      }
      ${
        metric === "jobs"
          ? `<div class="card"><h3><i data-lucide="briefcase"></i> ${unit === "town" ? "Town" : "Tract"} job access</h3>
        <p class="sub">${unit === "town" ? "Household-weighted average of its tracts' job access index" : "Job access index"}: jobs nearby, closer ones counting more (LAI, from LODES 2014): <b class="num">${Math.round(f.properties.jobs).toLocaleString("en-US")}</b>.
        The model's strongest place input for transit use. <a href="methodology.html#lai">Methodology</a></p></div>`
          : ""
      }
      ${
        metric === "retail"
          ? `<div class="card"><h3><i data-lucide="shopping-bag"></i> ${unit === "town" ? "Town" : "Tract"} retail access</h3>
        <p class="sub">${unit === "town" ? "Household-weighted average of its tracts' retail access index" : "Retail access index"}: retail jobs nearby, closer ones counting more (LAI, from LODES 2014): <b class="num">${Math.round(f.properties.retail).toLocaleString("en-US")}</b>.
        A stand-in for nearby shops. <a href="methodology.html#lai">Methodology</a></p></div>`
          : ""
      }
      ${
        METRICS[metric].med !== undefined
          ? (([
              rent,
              own,
              all,
            ]) => `<div class="card"><h3><i data-lucide="house"></i> ${unit === "town" ? "Town" : "Tract"} housing costs, $/month</h3>
        <p class="sub">${unit === "town" ? "Household-weighted average of its tracts' medians" : "Medians"} (ACS 2012–16 5-year, 2016 $):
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
        ${slider("trips", "Transit trips per household, /yr", 0, Math.max(1500, Math.ceil((s.trips * 2) / 100) * 100), 10)}
      </div>`
          : ""
      }
      ${sliders ? `<button class="btn" id="reset"${s.touched ? "" : " hidden"}><i data-lucide="rotate-ccw"></i> Reset to model values</button>` : ""}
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
      r = compute(s, costs.binCost);
    const b = compute(
      { ...s, inc: s.base.inc, hmo: s.base.h / 12, autos: s.base.autos, vmt: s.base.vmt, trips: s.base.trips },
      costs.binCost,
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

    const row = (name: string, bv: number, sv: number, f = usd) =>
      `<tr><td>${name}</td><td class="num">${f(bv)}</td>${
        s.touched
          ? `<td class="num">${f(sv)}</td>
      <td class="num ${Math.abs(sv - bv) < 0.5 ? "" : sv > bv ? "up" : "down"}">${sv - bv >= 0 ? "+" : "−"}${f(Math.abs(sv - bv))}</td>`
          : ""
      }</tr>`;
    $("table").innerHTML =
      !H && !T
        ? ""
        : `<table>
      <thead><tr><th>Per year</th><th>Model</th>${s.touched ? "<th>Custom</th><th>Change</th>" : ""}</tr></thead>
      <tbody>
      ${H ? row("Housing", b.h, r.h) : ""}
      ${
        T
          ? row("Owning cars", b.own, r.own) +
            row("Driving", b.drive, r.drive) +
            row("Transit", b.transit, r.transit) +
            `<tr class="sum"><td colspan="${s.touched ? 4 : 2}"></td></tr>` +
            row("Transportation (T)", b.t, r.t)
          : ""
      }
      ${H && T ? row("H + T", b.h + b.t, r.h + r.t) : ""}
      ${has("pct") ? row(`${H && T ? "H + T" : H ? "Housing" : "T"}, % of income`, (part(b) / b.inc) * 100, (part(r) / r.inc) * 100, pct) : ""}
      </tbody></table>
      ${T ? `<div class="sub">Unit costs: ${usd(r.c.auto)} per car per year · $${r.c.mile.toFixed(3)} per mile · $${s.tripCost.toFixed(2)} per transit trip</div>` : ""}`;
  }
}
