// One page, one map: the LAI and CNT tabs mount their own layers and sidebar into the same map, so switching
// keeps the basemap and camera and only swaps the data. index.html serves both URLs ("./" and "cnt.html").
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// The bundler can't follow maplibre's import.meta.url worker lookup; ship the worker as an asset instead.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs" with { type: "file" };
import * as cnt from "./cnt.ts";
import * as lai from "./main.ts";

const VIEWS = {
  lai: { ...lai, title: "Massachusetts housing + transportation costs: LAI 2016" },
  cnt: { ...cnt, title: "Massachusetts housing + transportation costs: CNT H+T Index" },
};
const viewOf = (): keyof typeof VIEWS => (location.pathname.endsWith("cnt.html") ? "cnt" : "lai");
VIEWS[viewOf()].preload();

maplibregl.setWorkerUrl(workerUrl);
const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/positron",
  center: [-71.06, 42.36],
  zoom: 9,
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
await map.once("load");
// Everything else on the map belongs to the mounted view.
const baseLayers = new Set(map.getStyle().layers.map(l => l.id));
const baseSources = new Set(Object.keys(map.getStyle().sources));

const tabs = document.querySelectorAll<HTMLAnchorElement>(".tabs a");
const $ = (id: string) => document.getElementById(id)!;
let current: AbortController | undefined;

async function show() {
  const v = viewOf();
  const switching = !!current;
  current?.abort();
  const ctl = (current = new AbortController());
  const camera = { center: map.getCenter(), zoom: map.getZoom() };
  const region = new URLSearchParams(location.search).get("region");

  for (const { id } of map.getStyle().layers.reverse()) if (!baseLayers.has(id)) map.removeLayer(id);
  for (const id of Object.keys(map.getStyle().sources)) if (!baseSources.has(id)) map.removeSource(id);
  map.getCanvas().style.cursor = "";
  $("panel").hidden = true;
  $("legend").textContent = "Loading map data…";
  document.title = VIEWS[v].title;
  for (const a of tabs) a.ariaCurrent = a.pathname.endsWith("cnt.html") === (v === "cnt") ? "page" : null;
  for (const el of document.querySelectorAll<HTMLElement>("[data-view]")) el.hidden = el.dataset.view !== v;
  // Towns (LAI) and places (CNT) have no counterpart; both have tracts.
  $("unit").querySelector<HTMLInputElement>('[value="tract"]')!.checked = true;

  await VIEWS[v].mount(map, ctl.signal);
  if (ctl.signal.aborted) return;
  // Same region after the view resolved ?region=: stay where the user was instead of the view's region fit.
  if (switching && new URLSearchParams(location.search).get("region") === region) map.jumpTo(camera);
  // Overlay layers start hidden; apply the toggles the user already set.
  for (const id of ["roads", "transit", "gateway"]) $(id).dispatchEvent(new Event("change"));
  VIEWS[v === "lai" ? "cnt" : "lai"].preload();
}

for (const a of tabs)
  a.addEventListener("click", e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    e.preventDefault();
    if (a.ariaCurrent) return;
    history.pushState(null, "", a.href);
    show();
  });
addEventListener("popstate", show);
show();
