import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// The bundler can't follow maplibre's import.meta.url worker lookup; ship the worker as an asset instead.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs" with { type: "file" };
maplibregl.setWorkerUrl(workerUrl);
import { COUNTY, METRICS, PROFILES, R, baseline, compute, deriveCosts, metricValue } from "./model.js";

const COLORS = ["#f7f4e9", "#f1dfb8", "#e8c088", "#d9985f", "#c0703f", "#9c4b2a", "#6e2f1b"];
const $ = id => document.getElementById(id);
const usd = v => "$" + Math.round(v).toLocaleString();
const pct = v => v.toFixed(1) + "%";

let features, costs, selected = null, state = null, hovered = null;
let profile = 0, metric = "ht";
const byId = new Map();

// ---- Sidebar menu ----
$("profiles").innerHTML = PROFILES.map((p, i) => `
  <label class="opt">
    <input type="radio" name="profile" value="${i}" ${i === profile ? "checked" : ""}>
    <span class="opt-text"><b>${p.name}</b><small>${p.detail}</small></span>
    <span class="opt-inc num" id="inc-${i}"></span>
  </label>`).join("");
$("metrics").innerHTML = Object.entries(METRICS).map(([k, m]) => `
  <label class="chip"><input type="radio" name="metric" value="${k}" ${k === metric ? "checked" : ""}><span>${m.label}</span></label>`).join("");
$("profiles").addEventListener("change", e => { profile = +e.target.value; restyle(); if (selected) select(selected); });
$("metrics").addEventListener("change", e => { metric = e.target.value; restyle(); });

// ---- Map ----
const map = new maplibregl.Map({
  container: "map",
  style: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
  center: [-71.06, 42.36], zoom: 9, attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
const tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "tip", offset: 14 });

const tractName = f => {
  const g = f.properties.geoid;
  return `Tract ${+g.slice(5, 9)}${g.slice(9) === "00" ? "" : "." + g.slice(9)}, ${COUNTY[f.properties.county]} Co.`;
};

const [data] = await Promise.all([fetch("data/boston_lai_tracts.geojson").then(r => r.json()), map.once("load")]);
features = data.features;
for (const f of features) byId.set(f.properties.geoid, f);
costs = deriveCosts(features);
// LAI fixes each profile's income region-wide, so any tract shows it.
PROFILES.forEach((_, i) => { $(`inc-${i}`).textContent = usd(features[0].properties.p[i][R.INC]); });

// Tracts go under the basemap's labels so place names stay readable.
const beforeLabels = map.getStyle().layers.find(l => l.type === "symbol")?.id;
map.addSource("tracts", { type: "geojson", data, promoteId: "geoid" });
map.addLayer({ id: "fill", type: "fill", source: "tracts", paint: {
  "fill-color": COLORS[0],
  "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.95, 0.78],
} }, beforeLabels);
map.addLayer({ id: "edges", type: "line", source: "tracts", paint: { "line-color": "#fff", "line-width": 0.5 } }, beforeLabels);
map.addLayer({ id: "selected", type: "line", source: "tracts", filter: ["==", ["get", "geoid"], ""],
  paint: { "line-color": "#1e2721", "line-width": 2.5 } }, beforeLabels);

const bounds = new maplibregl.LngLatBounds();
for (const f of features) {
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys) for (const pt of poly[0]) bounds.extend(pt);
}
map.fitBounds(bounds, { padding: 24, duration: 0 });

const setHover = id => {
  if (hovered === id) return;
  if (hovered) map.setFeatureState({ source: "tracts", id: hovered }, { hover: false });
  hovered = id;
  if (id) map.setFeatureState({ source: "tracts", id }, { hover: true });
};
map.on("mousemove", "fill", e => {
  const f = byId.get(e.features[0].properties.geoid);
  setHover(f.properties.geoid);
  map.getCanvas().style.cursor = "pointer";
  tip.setLngLat(e.lngLat).setHTML(`<b>${tractName(f)}</b><br>${METRICS[metric].long}:
    <span class="num">${METRICS[metric].fmt(metricValue(f.properties.p[profile], metric))}</span>`).addTo(map);
});
map.on("mouseleave", "fill", () => { setHover(null); map.getCanvas().style.cursor = ""; tip.remove(); });
map.on("click", "fill", e => select(byId.get(e.features[0].properties.geoid)));
document.addEventListener("keydown", e => { if (e.key === "Escape" && selected) close(); });

restyle();

// ---- Choropleth: 7 equal-count classes of the current metric for the current household ----
function restyle() {
  const vals = [];
  for (const f of features) {
    const v = metricValue(f.properties.p[profile], metric);
    vals.push(v);
    map.setFeatureState({ source: "tracts", id: f.properties.geoid }, { v });
  }
  vals.sort((a, b) => a - b);
  // step needs strictly increasing stops; ties (e.g. many 0-car tracts) collapse classes.
  const breaks = [...new Set([1, 2, 3, 4, 5, 6].map(k => vals[Math.floor(vals.length * k / 7)]))];
  map.setPaintProperty("fill", "fill-color",
    ["step", ["coalesce", ["feature-state", "v"], -Infinity], COLORS[0], ...breaks.flatMap((b, i) => [b, COLORS[i + 1]])]);

  const m = METRICS[metric];
  const n = breaks.length;
  $("legend").innerHTML = `<div class="legend-title">${m.long}</div>` +
    `<div class="legend-bar">${COLORS.slice(0, n + 1).map(c => `<i style="background:${c}"></i>`).join("")}</div>` +
    `<div class="legend-ticks num">${breaks.map(b => `<span>${m.fmt(b)}</span>`).join("")}</div>`;
  $("legend").style.setProperty("--n", n + 1);
}

// ---- Detail panel ----
function select(f) {
  selected = f;
  map.setFilter("selected", ["==", ["get", "geoid"], f.properties.geoid]);
  const row = f.properties.p[profile];
  const b = baseline(row);
  state = {
    base: { ...b, trips: row[R.TRIPS] },
    inc: b.inc, hmo: row[R.HMO], autos: b.autos, vmt: b.vmt, trips: row[R.TRIPS], link: true,
    tripCost: row[R.TRIPS] > 0 ? row[R.CTRANSIT] / row[R.TRIPS] : costs.tripCost[profile],
    milesPerCar: b.autos > 0 ? b.vmt / b.autos : null,
  };
  renderPanel();
}

function close() {
  selected = state = null;
  map.setFilter("selected", ["==", ["get", "geoid"], ""]);
  $("panel").hidden = true;
}

function slider(key, label, min, max, step) {
  return `<div class="slider">
    <div class="slider-top"><label for="${key}">${label}</label><span class="num" id="${key}-v"></span></div>
    <input type="range" id="${key}" min="${min}" max="${max}" step="${step}" value="${state[key]}">
    <div class="slider-base" id="${key}-b"></div></div>`;
}

function renderPanel() {
  const s = state, panel = $("panel");
  panel.hidden = false;
  panel.innerHTML = `
    <header class="panel-head">
      <div><h2>${tractName(selected)}</h2>
        <div class="sub">GEOID ${selected.properties.geoid} · ${PROFILES[profile].name}</div></div>
      <button class="icon" id="close" aria-label="Close panel">×</button>
    </header>
    <div id="bars"></div>
    <div class="card"><h3>Household</h3>
      ${slider("inc", "Income, $/yr", 5000, Math.max(250000, s.base.inc * 2), 1000)}
      ${slider("hmo", "Housing cost, $/month", 0, Math.max(6000, Math.ceil(s.hmo * 2 / 100) * 100), 25)}
    </div>
    <div class="card"><h3>Travel</h3>
      ${slider("autos", "Cars per household", 0, 4, 0.05)}
      ${slider("vmt", "Miles driven per household, /yr", 0, 60000, 250)}
      <label class="toggle"><input type="checkbox" id="link" ${s.link ? "checked" : ""} ${s.milesPerCar === null ? "disabled" : ""}>
        Keep miles per car fixed when cars change</label>
      ${slider("trips", "Transit trips per household, /yr", 0, Math.max(1500, Math.ceil(s.trips * 2 / 100) * 100), 10)}
    </div>
    <button class="btn" id="reset">Reset to model values</button>
    <div id="table"></div>
    <p class="note">T = cars × cost per car + miles × cost per mile + transit trips × cost per trip.
      Costs per car and per mile follow LAI's income bins; cost per trip is this tract's modeled average.
      Sliders change a household's behavior in this place; they do not predict what policy would cause.</p>`;
  for (const k of ["inc", "hmo", "autos", "vmt", "trips"]) {
    $(k).addEventListener("input", e => {
      s[k] = +e.target.value;
      if (k === "autos" && s.link && s.milesPerCar !== null) s.vmt = s.autos * s.milesPerCar;
      if (k === "vmt" && s.autos > 0) s.milesPerCar = s.vmt / s.autos;
      update();
    });
  }
  $("link").addEventListener("change", e => { s.link = e.target.checked; });
  $("reset").addEventListener("click", () => select(selected));
  $("close").addEventListener("click", close);
  update();
}

function update() {
  const s = state, r = compute(s, costs.binCost);
  const b = compute({ ...s, inc: s.base.inc, hmo: s.base.h / 12, autos: s.base.autos, vmt: s.base.vmt, trips: s.base.trips }, costs.binCost);
  const show = (k, txt, baseTxt, changed) => {
    $(k).value = s[k];
    const v = $(k + "-v");
    v.textContent = txt;
    v.classList.toggle("changed", changed);
    $(k + "-b").textContent = "model: " + baseTxt;
  };
  show("inc", usd(s.inc), usd(s.base.inc), Math.abs(s.inc - s.base.inc) >= 1);
  show("hmo", usd(s.hmo), usd(s.base.h / 12), Math.abs(s.hmo * 12 - s.base.h) >= 12);
  show("autos", s.autos.toFixed(2), s.base.autos.toFixed(2), Math.abs(s.autos - s.base.autos) >= 0.005);
  show("vmt", Math.round(s.vmt).toLocaleString(), Math.round(s.base.vmt).toLocaleString(), Math.abs(s.vmt - s.base.vmt) >= 1);
  show("trips", Math.round(s.trips).toLocaleString(), Math.round(s.base.trips).toLocaleString(), Math.abs(s.trips - s.base.trips) >= 1);

  const bar = (x, label) => {
    const share = (x.h + x.t) / x.inc * 100;
    const scale = Math.max(100, share + 5);  // % of income at the bar's right edge
    const w = v => v / x.inc * 100 / scale * 100;
    let left = 0;
    const seg = (v, cls) => { const html = `<span class="${cls}" style="left:${left}%;width:${w(v)}%"></span>`; left += w(v); return html; };
    return `<div class="bar-label"><span>${label}</span><b class="num ${share >= 45 ? "over" : ""}">${pct(share)}</b></div>
      <div class="bar">${seg(x.h, "house")}${seg(x.own, "own")}${seg(x.drive, "drive")}${seg(x.transit, "transit")}
      <span class="tick" style="left:${45 / scale * 100}%"><b>45%</b></span><span class="tick" style="left:${100 / scale * 100}%"><b>100%</b></span></div>`;
  };
  $("bars").innerHTML = `<div class="bars">${bar(b, "Model")}${bar(r, "Your scenario")}
    <div class="keys"><span><i class="house"></i>Housing</span><span><i class="own"></i>Owning cars</span><span><i class="drive"></i>Driving</span><span><i class="transit"></i>Transit</span></div>
    <div class="sub">Share of income spent on H+T</div></div>`;

  const row = (name, bv, sv, f = usd) => `<tr><td>${name}</td><td class="num">${f(bv)}</td><td class="num">${f(sv)}</td>
    <td class="num ${Math.abs(sv - bv) < 0.5 ? "" : sv > bv ? "up" : "down"}">${sv - bv >= 0 ? "+" : "−"}${f(Math.abs(sv - bv))}</td></tr>`;
  $("table").innerHTML = `<table>
    <thead><tr><th>Per year</th><th>Model</th><th>Scenario</th><th>Change</th></tr></thead>
    <tbody>
    ${row("Housing", b.h, r.h)}
    ${row("Owning cars", b.own, r.own)}
    ${row("Driving", b.drive, r.drive)}
    ${row("Transit", b.transit, r.transit)}
    <tr class="sum"><td colspan="4"></td></tr>
    ${row("Transportation (T)", b.t, r.t)}
    ${row("H + T", b.h + b.t, r.h + r.t)}
    ${row("H + T, % of income", (b.h + b.t) / b.inc * 100, (r.h + r.t) / r.inc * 100, pct)}
    </tbody></table>
    <div class="sub">Unit costs: ${usd(r.c.auto)} per car per year · $${r.c.mile.toFixed(3)} per mile · $${s.tripCost.toFixed(2)} per transit trip</div>`;
}
