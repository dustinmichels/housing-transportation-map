// The shared map and what both views draw on it: the area choropleth, overlays, hover tooltip and selection.
import * as maplibregl from "maplibre-gl";
import type {
  ExpressionSpecification,
  FillLayerSpecification,
  FilterSpecification,
  GeoJSONSource,
  LineLayerSpecification,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// Vite can't follow maplibre's import.meta.url worker lookup inside a dependency; ship the worker as an asset.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { computed, onScopeDispose, shallowRef, watch, watchEffect } from "vue";
import type { Feature } from "../scripts/lib.ts";
import type { Collection } from "./data.ts";
import { filters, ui } from "./state.ts";

type MapData = Parameters<GeoJSONSource["setData"]>[0];

export const COLORS = ["#f7f4e9", "#f1dfb8", "#e8c088", "#d9985f", "#c0703f", "#9c4b2a", "#6e2f1b"];
export const usd = (v: number) => "$" + Math.round(v).toLocaleString("en-US");
export const tractNo = (g: string) => `Tract ${+g.slice(5, 9)}${g.slice(9) === "00" ? "" : "." + g.slice(9)}`;

// Style layers and sources present at load; everything else belongs to the mounted view.
let base: { layers: Set<string>; sources: Set<string> };
export async function createMap(container: HTMLElement) {
  maplibregl.setWorkerUrl(workerUrl);
  const map = new maplibregl.Map({
    container,
    style: "https://tiles.openfreemap.org/styles/positron",
    center: [-71.06, 42.36],
    zoom: 9,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  await map.once("load");
  const style = map.getStyle();
  base = { layers: new Set(style.layers.map(l => l.id)), sources: new Set(Object.keys(style.sources)) };
  return map;
}

export function boundsOf(fs: Feature[]) {
  const b = new maplibregl.LngLatBounds();
  for (const { geometry: g } of fs)
    for (const poly of (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as [number, number][][][])
      for (const pt of poly[0]) b.extend(pt);
  return b;
}

/** Keep the view near `fs`: pan limited to their extent plus a margin, zoom out at most 1.5 levels past their fit. */
export function keepNear(map: maplibregl.Map, fs: Feature[]) {
  // Margin must cover the zoom-out: bounds 3x the extent ≈ 2^1.58, so maxBounds doesn't clamp before minZoom does.
  const bounds = boundsOf(fs);
  map.fitBounds(bounds, { padding: 24, duration: 0 });
  const [w, s, e, n] = bounds.toArray().flat();
  map.setMaxBounds([
    [w - (e - w), s - (n - s)],
    [e + (e - w), n + (n - s)],
  ]);
  map.setMinZoom(map.getZoom() - 1.5);
}

/** First symbol layer: area layers go under it so place names stay readable. */
export const beforeLabels = (map: maplibregl.Map) => map.getStyle().layers.find(l => l.type === "symbol")?.id;

type Options<P> = {
  /** Every area of the current unit; swapping it clears the selection. */
  data: () => Collection<P>;
  inRegion: (p: P) => boolean;
  /** Map-side twin of inRegion. */
  filter: () => FilterSpecification;
  value: (p: P) => number | null;
  /** Metric description, for the legend and tooltip. */
  label: () => string;
  fmt: () => (v: number) => string;
  /** [title, subtitle] for tooltip and panel. */
  describe: (p: P) => [string, string];
  /** Gateway Cities shown: names of the region's towns, or null for all. */
  cities: () => (string | null)[] | null;
  /** Areas the camera fits when the region changes. */
  fit: () => Feature[];
  /** Raised-slab look under the fill. */
  slab?: boolean;
};

// Call from a view's setup: layers and listeners are removed when the view unmounts.
export function useAreas<P extends { geoid: string }>(map: maplibregl.Map, o: Options<P>) {
  const selected = shallowRef<P | null>(null);
  const byId = computed(() => new Map(o.data().features.map(f => [f.properties.geoid, f.properties])));
  const shown = computed(() => o.data().features.filter(f => o.inRegion(f.properties)));
  const before = beforeLabels(map);
  const join = { "line-join": "round", "line-cap": "round" } as const;
  const hidden = { ...join, visibility: "none" } as const;

  map.addSource("areas", { type: "geojson", data: o.data() as MapData, promoteId: "geoid" });
  const fills = ["fill", "edges"];
  map.addLayer(
    {
      id: "fill",
      type: "fill",
      source: "areas",
      paint: { "fill-color": COLORS[0], "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.95, 0.78] },
    },
    before,
  );
  map.addLayer(
    { id: "edges", type: "line", source: "areas", paint: { "line-color": "#1e2721", "line-width": 0.4, "line-opacity": 0.15 } },
    before,
  );
  // A copy of the areas shifted down-left shows as the slab's side; an opaque copy in the basemap's background
  // color hides the rest of it under the translucent fill.
  if (o.slab)
    for (const [id, paint] of [
      ["side", { "fill-color": "#a3a39e", "fill-translate": [-4, 4] }],
      ["base", { "fill-color": map.getPaintProperty("background", "background-color") }],
    ] as [string, FillLayerSpecification["paint"]][]) {
      map.addLayer({ id, type: "fill", source: "areas", paint }, "fill");
      fills.push(id);
    }

  // Roads, rail and road names (OpenMapTiles schema); lines lifted above the fill so they read when on.
  const roads = map
    .getStyle()
    .layers.filter(l => "source-layer" in l && ["transportation", "transportation_name"].includes(l["source-layer"]!))
    .map(l => l.id);
  for (const id of roads) if (map.getLayer(id)!.type === "line") map.moveLayer(id, before);

  // GeoJSON URLs load in the worker, so they must be absolute.
  const dataUrl = (file: string) => new URL(`data/${file}`, location.href).href;
  // MBTA rail (fetch_transit.ts). Official line colors; commuter rail drawn thinner, underneath.
  const LINE_COLORS = { RED: "#da291c", ORANGE: "#ed8b00", BLUE: "#003da5", GREEN: "#00843d", CR: "#80276c" };
  const isCR: ExpressionSpecification = ["==", ["get", "line"], "CR"];
  map.addSource("transit", { type: "geojson", data: dataUrl("mbta_lines.geojson") });
  const transitLayout: LineLayerSpecification["layout"] = { ...hidden, "line-sort-key": ["case", isCR, 0, 1] };
  map.addLayer(
    {
      id: "transit-casing",
      type: "line",
      source: "transit",
      layout: transitLayout,
      paint: { "line-color": "#fff", "line-width": ["case", isCR, 3.5, 5] },
    },
    before,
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
    before,
  );

  // Gateway Cities (fetch_towns.ts): glowing outlines; the fill is invisible except to tint a hovered city.
  map.addSource("gateway", { type: "geojson", data: dataUrl("gateway_cities.geojson"), promoteId: "name" });
  map.addLayer(
    {
      id: "gateway-fill",
      type: "fill",
      source: "gateway",
      layout: { visibility: "none" },
      paint: { "fill-color": "#1f5f8b", "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.4, 0] },
    },
    before,
  );
  // Wide blurred halo under the core line reads as a glow.
  map.addLayer(
    {
      id: "gateway-casing",
      type: "line",
      source: "gateway",
      layout: hidden,
      paint: { "line-color": "#4fa3d9", "line-width": 10, "line-blur": 6, "line-opacity": 0.7 },
    },
    before,
  );
  map.addLayer(
    { id: "gateway", type: "line", source: "gateway", layout: hidden, paint: { "line-color": "#1f5f8b", "line-width": 1.5 } },
    before,
  );
  const gateways = ["gateway-fill", "gateway-casing", "gateway"];

  // Selection sits above everything (labels included); white halo keeps it visible on dark fills.
  for (const [id, paint] of [
    ["selected-halo", { "line-color": "#fff", "line-width": 6 }],
    ["selected", { "line-color": "#1e2721", "line-width": 2.5 }],
  ] as [string, LineLayerSpecification["paint"]][])
    map.addLayer({ id, type: "line", source: "areas", layout: join, paint });

  const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "tip", offset: 14 });
  const hovers: Record<string, string | number | null> = { areas: null, gateway: null };
  const setHover = (source: string, id: string | number | null) => {
    if (hovers[source] === id) return;
    if (hovers[source] !== null) map.setFeatureState({ source, id: hovers[source]! }, { hover: false });
    hovers[source] = id;
    if (id !== null) map.setFeatureState({ source, id }, { hover: true });
  };

  // ---- Reactive wiring; watchers run in creation order, so data swaps before restyle ----
  watch(o.data, d => {
    selected.value = null; // ids differ between units
    setHover("areas", null);
    tip.remove();
    map.getSource<GeoJSONSource>("areas")!.setData(d as MapData);
  });
  watchEffect(() => {
    const f = o.filter();
    for (const id of fills) map.setFilter(id, f);
  });
  watchEffect(() => {
    const names = o.cities();
    for (const id of gateways) map.setFilter(id, names ? ["in", ["get", "name"], ["literal", names]] : true);
  });
  const show = (ids: string[], on: string) => {
    for (const id of ids) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  };
  watchEffect(() => show(roads, filters.roads));
  watchEffect(() => show(["transit-casing", "transit"], filters.transit));
  watchEffect(() => show(gateways, filters.gateway));
  let first = true;
  watch(
    o.fit,
    fs => {
      map.fitBounds(boundsOf(fs), { padding: 24, animate: !first });
      first = false;
    },
    { immediate: true },
  );
  // Close the panel when its area leaves the region.
  watch(shown, fs => {
    if (selected.value && !fs.some(f => f.properties === selected.value)) selected.value = null;
  });
  watchEffect(() => {
    const id = selected.value?.geoid ?? "";
    for (const l of ["selected-halo", "selected"]) map.setFilter(l, ["==", ["get", "geoid"], id]);
  });

  // Choropleth: 7 equal-count classes of the current metric.
  watchEffect(() => {
    const vals: number[] = [];
    for (const { properties: p } of shown.value) {
      const v = o.value(p);
      if (v !== null) vals.push(v);
      map.setFeatureState({ source: "areas", id: p.geoid }, { v });
    }
    vals.sort((a, b) => a - b);
    // step needs strictly increasing stops; ties (e.g. many 0-car tracts) collapse classes.
    const breaks = [...new Set([1, 2, 3, 4, 5, 6].map(k => vals[Math.floor((vals.length * k) / 7)]))];
    // Areas without data (null state) are grey.
    map.setPaintProperty("fill", "fill-color", [
      "case",
      ["!=", ["typeof", ["feature-state", "v"]], "number"],
      "#ccc",
      ["step", ["feature-state", "v"], COLORS[0], ...breaks.flatMap((b, i) => [b, COLORS[i + 1]])],
    ]);
    const fmt = o.fmt();
    ui.legend = { title: o.label(), colors: COLORS.slice(0, breaks.length + 1), ticks: breaks.map(fmt) };
  });

  // Below this zoom, with Gateway Cities on, hovering inside a city shows the city instead of the area.
  const CITY_ZOOM = 11;
  const subs = [
    map.on("mousemove", "fill", e => {
      map.getCanvas().style.cursor = "pointer";
      // Hidden layers return nothing, so this only finds cities while they are shown.
      const city = map.getZoom() < CITY_ZOOM && map.queryRenderedFeatures(e.point, { layers: ["gateway-fill"] })[0];
      if (city) {
        setHover("areas", null);
        setHover("gateway", city.properties.name);
        tip.setLngLat(e.lngLat).setHTML(`<b>${city.properties.name}</b> <span class="sub">Gateway City</span>`).addTo(map);
        return;
      }
      setHover("gateway", null);
      const p = byId.value.get(e.features![0].properties.geoid);
      // Right after a unit switch the old tiles still render, and their ids are not in the new data.
      if (!p) return void tip.remove();
      setHover("areas", p.geoid);
      const v = o.value(p);
      const [title, sub] = o.describe(p);
      tip
        .setLngLat(e.lngLat)
        .setHTML(
          `<b>${title}</b> <span class="sub">${sub}</span><br>${o.label()}: <span class="num">${v === null ? "no data" : o.fmt()(v)}</span>`,
        )
        .addTo(map);
    }),
    map.on("mouseleave", "fill", () => {
      setHover("areas", null);
      setHover("gateway", null);
      map.getCanvas().style.cursor = "";
      tip.remove();
    }),
    map.on("click", "fill", e => {
      const p = byId.value.get(e.features![0].properties.geoid);
      if (p) selected.value = p;
    }),
  ];
  const ac = new AbortController();
  document.addEventListener("keydown", e => e.key === "Escape" && (selected.value = null), { signal: ac.signal });

  onScopeDispose(() => {
    ac.abort();
    tip.remove();
    for (const s of subs) s.unsubscribe();
    map.getCanvas().style.cursor = "";
    for (const { id } of map.getStyle().layers.reverse()) if (!base.layers.has(id)) map.removeLayer(id);
    for (const id of Object.keys(map.getStyle().sources)) if (!base.sources.has(id)) map.removeSource(id);
    Object.assign(ui, { legend: null, incomes: [], amiNote: "" });
  });
  return { selected, shown };
}
