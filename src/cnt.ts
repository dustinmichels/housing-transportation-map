// CNT H+T Index view: tracts or places colored by one CNT metric for one CNT household, plus a read-only detail
// panel. No sliders: CNT publishes only outputs, not the per-household inputs main.ts's sliders need.
import { ExternalLink, X, createIcons } from "lucide";
import * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, FilterSpecification, GeoJSONSource, LayerSpecification, LineLayerSpecification } from "maplibre-gl";
import type { CntArea, Feature } from "../scripts/lib.ts";
import { COUNTY } from "./model.ts";

createIcons({ icons: { ExternalLink } });

type Collection = { type: "FeatureCollection"; features: Feature<CntArea>[] };
// Loaded once per unit, kept for later mounts; app.ts preloads tracts ahead of a tab switch.
const loaded: Record<string, Promise<Collection>> = {};
const load = (u: string) =>
  (loaded[u] ??= fetch(`data/cnt_${u}s.geojson`).then(r => r.json())).catch(err => {
    $("legend").textContent = "Couldn't load map data. Reload to try again.";
    throw err;
  });
export const preload = () => load("tract");

type Key = Exclude<keyof CntArea, "geoid" | "region" | "name" | "hh">;
// perHh metrics hold one value per PROFILES entry (fetch_cnt.ts); the rest are one value per area.
const pct = (v: number) => v.toFixed(0) + "%";
const kusd = (v: number) => "$" + (v / 1000).toFixed(1) + "k";
const METRICS: Record<Key, { label: string; long: string; fmt: (v: number) => string; perHh?: boolean }> = {
  ht: { label: "H+T", long: "Housing + transportation, % of income", fmt: pct, perHh: true },
  h: { label: "Housing", long: "Housing, % of income", fmt: pct, perHh: true },
  t: { label: "Transportation", long: "Transportation, % of income", fmt: pct, perHh: true },
  tcost: { label: "Transportation $", long: "Transportation cost, $/year", fmt: kusd, perHh: true },
  autos: { label: "Cars", long: "Cars per household", fmt: v => v.toFixed(2), perHh: true },
  vmt: { label: "Miles driven", long: "Miles driven per household, per year", fmt: v => (v / 1000).toFixed(1) + "k", perHh: true },
  transit: { label: "Transit commuters", long: "Commuters taking transit, %", fmt: pct, perHh: true },
  hcost: { label: "Housing $", long: "Housing cost: owner (with mortgage) and renter medians, weighted by tenure, $/month", fmt: kusd },
  rent: { label: "Rent", long: "Median gross rent, $/month (ACS)", fmt: kusd },
  smoc: { label: "Owner costs", long: "Median owner costs, owners with a mortgage, $/month (ACS)", fmt: kusd },
  co2: { label: "Driving CO₂", long: "CO₂ from household driving, tonnes/year", fmt: v => v.toFixed(1) },
  compact: { label: "Compactness", long: "CNT compact neighborhood score, 0–10", fmt: v => v.toFixed(1) },
  jobs: { label: "Job access", long: "CNT job access score, 0–10", fmt: v => v.toFixed(1) },
};
const PROFILES = [
  { name: "Regional typical household", short: "Typical", detail: "100% AMI · average size and commuters" },
  { name: "Regional moderate household", short: "Moderate", detail: "80% AMI · average size and commuters" },
  { name: "National typical household", short: "National", detail: "US median income · average size and commuters" },
];
const BOSTON = "Boston-Cambridge-Newton, MA-NH";
const COLORS = ["#f7f4e9", "#f1dfb8", "#e8c088", "#d9985f", "#c0703f", "#9c4b2a", "#6e2f1b"];
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ?metric= and ?region= use LAI's keys and codes (main.ts) so the view carries across the data-source tabs;
// values with no CNT match fall back to the defaults. Maps, not objects: keys come from the URL.
const LAI_METRIC = new Map<string, Key>([
  ["medRent", "rent"],
  ["medOwn", "smoc"],
  ["medAll", "hcost"],
]);
// LAI region code (CBSA) → CNT region (CBSA name). LAI's Franklin Co. and Nantucket have no CNT region.
const LAI_REGION = new Map([
  ["14460", BOSTON],
  ["49340", "Worcester, MA-CT"],
  ["39300", "Providence-Warwick, RI-MA"],
  ["44140", "Springfield, MA"],
  ["12700", "Barnstable Town, MA"],
  ["38340", "Pittsfield, MA"],
  ["47240", "Vineyard Haven, MA"],
  ["all", "all"],
]);
export async function mount(map: maplibregl.Map, signal: AbortSignal) {
  const query = new URLSearchParams(location.search);
  const qMetric = query.get("metric") ?? "";
  const qKey = LAI_METRIC.get(qMetric) ?? qMetric;
  let metric: Key = Object.hasOwn(METRICS, qKey) ? (qKey as Key) : "ht",
    profile = 0,
    region = LAI_REGION.get(query.get("region") ?? "") ?? BOSTON,
    unit = "tract", // "tract" or "place"; CNT file is cnt_<unit>s.geojson
    hovered: string | null = null,
    selected: CntArea | null = null;
  // Tab links carry the live query so switching data source keeps the view.
  const tabs = document.querySelectorAll<HTMLAnchorElement>(".tabs a");
  function setParam(k: string, v: string | undefined) {
    const url = new URL(location.href);
    if (v === undefined) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
    history.replaceState(null, "", url);
    for (const a of tabs) a.search = url.search;
  }
  function syncUrl() {
    setParam("metric", metric === "ht" ? undefined : ([...LAI_METRIC].find(([, k]) => k === metric)?.[0] ?? metric));
    setParam("region", region === BOSTON ? undefined : [...LAI_REGION].find(([, r]) => r === region)?.[0]);
  }
  syncUrl();
  const valueOf = (p: CntArea) => {
    const v = p[metric];
    return Array.isArray(v) ? v[profile] : v;
  };

  // ---- Sidebar menu (same markup and classes as main.ts) ----
  const CHIPS: Key[] = ["ht", "h", "t"];
  $("metrics").innerHTML =
    CHIPS.map(
      k =>
        `<label class="chip"><input type="radio" name="metric" value="${k}" ${k === metric ? "checked" : ""}><span>${METRICS[k].label}</span></label>`,
    ).join("") +
    // required + hidden empty option: the select is :valid only while one of its metrics is active.
    `<label class="chip"><span id="other-name">Select other ▾</span><select id="other" class="cover" required><option value="" hidden>Select other</option>${Object.entries(
      METRICS,
    )
      .filter(([k]) => !CHIPS.includes(k as Key))
      .map(([k, m]) => `<option value="${k}">${m.label}</option>`)
      .join("")}</select></label>`;
  $("profiles").innerHTML = PROFILES.map(
    (p, i) => `
    <label class="opt">
      <input type="radio" name="profile" value="${i}" ${i === profile ? "checked" : ""}>
      <span class="opt-text"><b>${p.name}</b><small>${p.detail}</small></span>
    </label>`,
  ).join("");
  // Sync the "Other" label and household radios with `metric`.
  function showMetric() {
    $("other-name").textContent = `${$<HTMLSelectElement>("other").value ? METRICS[metric].label : "Select other"} ▾`;
    for (const r of $("profiles").querySelectorAll("input")) r.disabled = !METRICS[metric].perHh;
  }
  if (!CHIPS.includes(metric)) $<HTMLSelectElement>("other").value = metric;
  showMetric();
  $("metrics").addEventListener(
    "change",
    e => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      metric = t.value as Key;
      syncUrl();
      // Chips and dropdown are one choice: picking one clears the other.
      if (t.id === "other") for (const r of $("metrics").querySelectorAll("input")) r.checked = false;
      else $<HTMLSelectElement>("other").value = "";
      showMetric();
      restyle();
    },
    { signal },
  );
  $("profiles").addEventListener(
    "change",
    e => {
      profile = +(e.target as HTMLInputElement).value;
      restyle();
      if (selected) renderPanel();
    },
    { signal },
  );
  $("ami-note").textContent = "AMI: median household income of the area's metro area (CBSA).";

  // ---- Map ----
  const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "tip", offset: 14 });

  // Tracts tile the whole state, so they set the region list, the region's fit and its Gateway Cities.
  const tracts = await load("tract");
  if (signal.aborted) return;
  let data = tracts;
  let byId = new Map(data.features.map(f => [f.properties.geoid, f.properties]));
  const regions = [...new Set(tracts.features.map(f => f.properties.region).filter(r => r !== null))].sort();
  $("region").innerHTML = [...regions.map(r => [r, r]), ["all", "All Massachusetts"]]
    .map(([v, name]) => `<option value="${v}">${name}</option>`)
    .join("");
  $<HTMLSelectElement>("region").value = region;
  $("region").addEventListener(
    "change",
    e => {
      region = (e.target as HTMLSelectElement).value;
      syncUrl();
      for (const id of ["fill", "edges"]) map.setFilter(id, regionFilter());
      for (const id of ["gateway-casing", "gateway"]) map.setFilter(id, gatewayFilter());
      if (selected && region !== "all" && !selected.region?.includes(region)) close();
      fit();
      restyle();
    },
    { signal },
  );
  $("unit").addEventListener(
    "change",
    async e => {
      const u = (unit = (e.target as HTMLInputElement).value);
      const d = await load(u);
      if (u !== unit || signal.aborted) return; // a later toggle or tab switch won the race
      setHover(null);
      close(); // geoids differ between tracts and places
      tip.remove();
      data = d;
      byId = new Map(d.features.map(f => [f.properties.geoid, f.properties]));
      map.getSource<GeoJSONSource>("areas")!.setData(d as Parameters<GeoJSONSource["setData"]>[0]);
      restyle();
    },
    { signal },
  );
  // Substring, not equality: places straddling metros carry both CBSA names, comma-joined. No CBSA name contains another.
  const inRegion = (f: Feature<CntArea>) => region === "all" || !!f.properties.region?.includes(region);
  const shown = () => data.features.filter(inRegion);
  const regionFilter = (): FilterSpecification => (region === "all" ? true : ["in", region, ["coalesce", ["get", "region"], ""]]);
  // Gateway city names match tract town names.
  const gatewayFilter = (): FilterSpecification =>
    region === "all"
      ? true
      : ["in", ["get", "name"], ["literal", [...new Set(tracts.features.filter(inRegion).map(f => f.properties.name))]]];

  const beforeLabels = map.getStyle().layers.find(l => l.type === "symbol")?.id;
  map.addSource("areas", { type: "geojson", data: data as Parameters<GeoJSONSource["setData"]>[0], promoteId: "geoid" });
  map.addLayer(
    {
      id: "fill",
      type: "fill",
      source: "areas",
      filter: regionFilter(),
      paint: { "fill-color": COLORS[0], "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.95, 0.78] },
    },
    beforeLabels,
  );
  map.addLayer(
    {
      id: "edges",
      type: "line",
      source: "areas",
      filter: regionFilter(),
      paint: { "line-color": "#1e2721", "line-width": 0.3, "line-opacity": 0.15 },
    },
    beforeLabels,
  );

  // Overlays (same sources and styling as main.ts, minus the Gateway hover tint).
  const setVisible = (ids: string[], on: boolean) => {
    for (const id of ids) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  };
  const onToggle = (id: string, layers: string[]) =>
    $(id).addEventListener("change", e => setVisible(layers, (e.target as HTMLInputElement).checked), { signal });
  // Roads, rail and road names (OpenMapTiles schema); lines lifted above the fill so they read when on.
  const roadLayers = map
    .getStyle()
    .layers.filter((l: LayerSpecification) => "source-layer" in l && ["transportation", "transportation_name"].includes(l["source-layer"]!))
    .map(l => l.id);
  for (const id of roadLayers) if (map.getLayer(id)!.type === "line") map.moveLayer(id, beforeLabels);
  setVisible(roadLayers, false);
  onToggle("roads", roadLayers);
  // GeoJSON URLs load in the worker, so they must be absolute.
  const dataUrl = (file: string) => new URL(`data/${file}`, location.href).href;
  const join = { "line-join": "round", "line-cap": "round" } as const;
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
  onToggle("transit", ["transit-casing", "transit"]);
  map.addSource("gateway", { type: "geojson", data: dataUrl("gateway_cities.geojson") });
  map.addLayer(
    {
      id: "gateway-casing",
      type: "line",
      source: "gateway",
      filter: gatewayFilter(),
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
      filter: gatewayFilter(),
      layout: { ...join, visibility: "none" },
      paint: { "line-color": "#1f5f8b", "line-width": 1.5 },
    },
    beforeLabels,
  );
  onToggle("gateway", ["gateway-casing", "gateway"]);
  // Selection sits above everything (labels included); white halo keeps it visible on dark fills.
  const none: FilterSpecification = ["==", ["get", "geoid"], ""];
  for (const [id, paint] of [
    ["selected-halo", { "line-color": "#fff", "line-width": 6 }],
    ["selected", { "line-color": "#1e2721", "line-width": 2.5 }],
  ] as [string, LineLayerSpecification["paint"]][])
    map.addLayer({ id, type: "line", source: "areas", filter: none, layout: join, paint });

  function fit() {
    const b = new maplibregl.LngLatBounds();
    for (const { geometry: g } of tracts.features.filter(inRegion))
      for (const poly of (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as [number, number][][][])
        for (const pt of poly[0]) b.extend(pt);
    map.fitBounds(b, { padding: 24, duration: 0 });
  }
  fit();

  const setHover = (id: string | null) => {
    if (hovered === id) return;
    if (hovered) map.setFeatureState({ source: "areas", id: hovered }, { hover: false });
    hovered = id;
    if (id) map.setFeatureState({ source: "areas", id }, { hover: true });
  };
  // [title, subtitle] for tooltip and panel.
  function describe(p: CntArea) {
    if (unit === "place") return [p.name, "Census place"];
    const g = p.geoid;
    return [`${p.name}, ${COUNTY[g.slice(2, 5)]} Co.`, `Tract ${+g.slice(5, 9)}${g.slice(9, 11) === "00" ? "" : "." + g.slice(9, 11)}`];
  }
  const subs = [
    map.on("mousemove", "fill", e => {
      map.getCanvas().style.cursor = "pointer";
      const p = byId.get(e.features![0].properties.geoid)!;
      setHover(p.geoid);
      const v = valueOf(p);
      const [title, sub] = describe(p);
      tip
        .setLngLat(e.lngLat)
        .setHTML(
          `<b>${title}</b> <span class="sub">${sub}</span><br>${METRICS[metric].long}:
        <span class="num">${v === null ? "no data" : METRICS[metric].fmt(v)}</span>`,
        )
        .addTo(map);
    }),
    map.on("mouseleave", "fill", () => {
      setHover(null);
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
  $("panel").addEventListener(
    "click",
    e => {
      if ((e.target as Element).closest("#close")) close();
    },
    { signal },
  );

  restyle();

  // ---- Choropleth: 7 equal-count classes of the current metric (main.ts restyle) ----
  function restyle() {
    const vals: number[] = [];
    for (const { properties: p } of shown()) {
      const v = valueOf(p);
      if (v !== null) vals.push(v);
      map.setFeatureState({ source: "areas", id: p.geoid }, { v });
    }
    vals.sort((a, b) => a - b);
    // step needs strictly increasing stops; ties collapse classes.
    const breaks = [...new Set([1, 2, 3, 4, 5, 6].map(k => vals[Math.floor((vals.length * k) / 7)]))];
    map.setPaintProperty("fill", "fill-color", [
      "case",
      ["!=", ["typeof", ["feature-state", "v"]], "number"],
      "#ccc",
      ["step", ["feature-state", "v"], COLORS[0], ...breaks.flatMap((b, i) => [b, COLORS[i + 1]])],
    ]);
    const m = METRICS[metric];
    $("legend").innerHTML =
      `<div class="legend-title">${m.long}</div>` +
      `<div class="legend-bar">${COLORS.slice(0, breaks.length + 1)
        .map(c => `<i style="background:${c}"></i>`)
        .join("")}</div>` +
      `<div class="legend-ticks num">${breaks.map(b => `<span>${m.fmt(b)}</span>`).join("")}</div>`;
    $("legend").style.setProperty("--n", String(breaks.length + 1));
  }

  // ---- Detail panel: CNT's values for the clicked area, all three households side by side ----
  function select(p: CntArea) {
    selected = p;
    for (const id of ["selected-halo", "selected"]) map.setFilter(id, ["==", ["get", "geoid"], p.geoid]);
    renderPanel();
  }
  function close() {
    selected = null;
    for (const id of ["selected-halo", "selected"]) map.setFilter(id, none);
    $("panel").hidden = true;
  }
  type HhKey = { [K in Key]: CntArea[K] extends unknown[] ? K : never }[Key];
  const usd = (v: number) => "$" + Math.round(v).toLocaleString("en-US");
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
    ["co2", "Driving CO₂, tonnes/yr", v => v.toFixed(1)],
    ["compact", "Compactness, 0–10", v => v.toFixed(1)],
    ["jobs", "Job access, 0–10", v => v.toFixed(1)],
  ];
  const BENCH = 45; // CNT's H+T affordability benchmark, % of income
  function renderPanel() {
    const p = selected!,
      [title, sub] = describe(p),
      panel = $("panel");
    const val = (v: number | null, f: (v: number) => string) => (v === null ? "no data" : f(v));
    const scale = Math.max(100, ...p.ht.map(v => (v ?? 0) + 5)); // % of income at the bar's right edge
    const at = (v: number) => (v / scale) * 100;
    const bar = (i: number) => {
      const [h, t, ht] = [p.h[i], p.t[i], p.ht[i]];
      return `<div class="bar-row${i === profile ? "" : " idle"}"><span>${PROFILES[i].short}</span>
        <div class="bar">${h !== null && t !== null ? `<span class="house" style="left:0;width:${at(h)}%"></span><span class="trans" style="left:${at(h)}%;width:${at(t)}%"></span>` : ""}
        <span class="tick" style="left:${at(BENCH)}%"></span><span class="tick" style="left:${at(100)}%"></span></div>
        <b class="num ${ht !== null && ht >= BENCH ? "over" : ""}">${val(ht, pct)}</b></div>`;
    };
    panel.hidden = false;
    panel.innerHTML = `
      <header class="panel-head">
        <div><h2>${title}</h2><div class="sub">${sub} · ${p.hh.toLocaleString("en-US")} households</div></div>
        <button class="icon" id="close" aria-label="Close panel"><i data-lucide="x"></i></button>
      </header>
      <div class="bars wide">${PROFILES.map((_, i) => bar(i)).join("")}
        <div class="bar-row"><span></span><div class="ticks"><b style="left:${at(BENCH)}%">${BENCH}%</b><b style="left:${at(100)}%">100%</b></div><span></span></div>
        <div class="keys"><span><i class="house"></i>Housing</span><span><i class="trans"></i>Transportation</span></div>
        <div class="sub">Share of income spent on H+T</div></div>
      <table>
        <thead><tr><th>Per household</th>${PROFILES.map(q => `<th>${q.short}</th>`).join("")}</tr></thead>
        <tbody>${HH_ROWS.map(([k, name, f]) => `<tr><td>${name}</td>${p[k].map(v => `<td class="num">${val(v, f)}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>
      <table>
        <thead><tr><th>${unit === "place" ? "Place" : "Tract"}, all households</th><th></th></tr></thead>
        <tbody>${AREA_ROWS.map(([k, name, f]) => `<tr><td>${name}</td><td class="num">${val(p[k], f)}</td></tr>`).join("")}</tbody>
      </table>
      <p class="note">CNT's modeled values for three standard households, not actual residents (2022 ACS). The dashed line marks
        CNT's ${BENCH}% H+T affordability benchmark.</p>`;
    createIcons({ icons: { X }, root: panel });
  }
}
