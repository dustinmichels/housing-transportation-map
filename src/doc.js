import { ArrowLeft, createIcons } from "lucide";
import { BOSTON } from "./model.js";

createIcons({ icons: { ArrowLeft } });

// Locator map for the methodology page: the 904 Boston-region tracts, shaded by county, drawn as plain SVG.
const COUNTIES = { "017": "Middlesex", "025": "Suffolk", "009": "Essex", "021": "Norfolk", "023": "Plymouth" };
const FILLS = { "009": "#d7e1d1", "017": "#c7d5c0", "021": "#dbe4d5", "023": "#cbd8c4", "025": "#b4c6ac" };
const W = 720;
const BOSTON_XY = [-71.0589, 42.3601];

// Only the methodology page has the locator map; other doc pages share the tooltips below.
const svg = document.getElementById("tracts");
if (svg) await drawLocator(svg);

async function drawLocator(svg) {
  const features = (await fetch("data/lai_tracts.geojson").then(r => r.json())).features.filter(f => f.properties.region === BOSTON);
  const polys = f => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates);

  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const f of features)
    for (const p of polys(f))
      for (const [x, y] of p[0]) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  // Equirectangular, x scaled by cos(latitude): accurate enough at metro scale.
  const kx = Math.cos((((y0 + y1) / 2) * Math.PI) / 180);
  const s = W / ((x1 - x0) * kx);
  const H = Math.ceil((y1 - y0) * s);
  const px = ([x, y]) => [(x - x0) * kx * s, (y1 - y) * s];
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

  const d = {},
    sum = {},
    n = {};
  for (const f of features) {
    const c = f.properties.county;
    d[c] ??= "";
    sum[c] ??= [0, 0];
    n[c] = (n[c] ?? 0) + 1;
    for (const p of polys(f))
      for (const ring of p) {
        d[c] +=
          "M" +
          ring
            .map(pt =>
              px(pt)
                .map(v => v.toFixed(1))
                .join(","),
            )
            .join("L") +
          "Z";
      }
    const [cx, cy] = px(polys(f)[0][0][0]);
    sum[c][0] += cx;
    sum[c][1] += cy;
  }
  const ns = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, text) => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    return svg.appendChild(e);
  };
  for (const c of Object.keys(COUNTIES))
    el("path", { d: d[c], fill: FILLS[c], stroke: "#edf1ea", "stroke-width": 0.5, "fill-rule": "evenodd" });
  // Labels at the mean of tract anchor points; Suffolk sits under the Boston marker, so nudge it.
  for (const [c, name] of Object.entries(COUNTIES)) {
    const [lx, ly] = [sum[c][0] / n[c], sum[c][1] / n[c] + (c === "025" ? 26 : 0)];
    const t = el("text", { x: lx.toFixed(0), y: ly.toFixed(0), "text-anchor": "middle", class: "county-label" }, name + " ");
    const sp = document.createElementNS(ns, "tspan");
    sp.setAttribute("class", "n");
    sp.textContent = n[c];
    t.appendChild(sp);
  }
  const [bx, by] = px(BOSTON_XY);
  el("circle", { cx: bx.toFixed(1), cy: by.toFixed(1), r: 3, class: "city" });
  el("text", { x: (bx + 7).toFixed(1), y: (by - 6).toFixed(1), class: "city-label" }, "Boston");
}

// Acronym tooltips: wrap every glossary term in page text with <abbr>; one shared tip shows instantly on hover, focus or click.
const ACRONYMS = {
  "CPI-U": "Consumer Price Index for All Urban Consumers",
  "H+T": "Housing plus transportation costs",
  HUD: "U.S. Department of Housing and Urban Development",
  DOT: "U.S. Department of Transportation",
  LAI: "Location Affordability Index",
  ACS: "American Community Survey",
  CNT: "Center for Neighborhood Technology",
  CES: "Consumer Expenditure Survey",
  EIA: "U.S. Energy Information Administration",
  NTD: "National Transit Database",
  LEHD: "Longitudinal Employer-Household Dynamics",
  LODES: "LEHD Origin-Destination Employment Statistics",
  TIGER: "Topologically Integrated Geographic Encoding and Referencing",
  EPA: "Environmental Protection Agency",
  VIN: "Vehicle Identification Number",
  CBSA: "Core-Based Statistical Area",
  GEOID: "Census geographic identifier",
  WGS84: "World Geodetic System 1984 (standard latitude/longitude)",
  CPI: "Consumer Price Index",
  AAA: "American Automobile Association",
  MBTA: "Massachusetts Bay Transportation Authority",
  FRED: "Federal Reserve Economic Data",
  mpg: "miles per gallon",
};
const re = new RegExp(
  `\\b(${Object.keys(ACRONYMS)
    .map(k => k.replace(/[+-]/g, "\\$&"))
    .join("|")})\\b`,
  "g",
);
const walker = document.createTreeWalker(document.querySelector(".page"), NodeFilter.SHOW_TEXT, {
  acceptNode: t => (t.parentElement.closest("code, svg, abbr, title") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
});
const texts = [];
while (walker.nextNode()) if (walker.currentNode.data.search(re) >= 0) texts.push(walker.currentNode);
for (const t of texts) {
  const frag = document.createDocumentFragment();
  for (const [i, part] of t.data.split(re).entries()) {
    if (i % 2) {
      const a = frag.appendChild(document.createElement("abbr"));
      a.dataset.tip = ACRONYMS[part];
      a.setAttribute("aria-description", ACRONYMS[part]);
      a.tabIndex = 0;
      a.textContent = part;
    } else if (part) frag.append(part);
  }
  t.replaceWith(frag);
}
// Fixed-position tip so table scroll containers can't clip it; native title would add a second, delayed tooltip.
const tip = document.body.appendChild(document.createElement("div"));
tip.className = "tip";
tip.hidden = true;
tip.setAttribute("aria-hidden", "true");
let pinned = null;
const show = a => {
  tip.textContent = a.dataset.tip;
  tip.hidden = false;
  const r = a.getBoundingClientRect(),
    w = tip.offsetWidth,
    h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))}px`;
  tip.style.top = `${r.top - h - 6 < 8 ? r.bottom + 6 : r.top - h - 6}px`;
};
const hide = () => {
  tip.hidden = true;
  pinned = null;
};
document.addEventListener("mouseover", e => {
  const a = e.target.closest?.("abbr[data-tip]");
  if (a) show(a);
});
document.addEventListener("mouseout", e => {
  if (e.target.closest?.("abbr[data-tip]") && !pinned) tip.hidden = true;
});
document.addEventListener("focusin", e => {
  if (e.target.matches("abbr[data-tip]")) show(e.target);
});
document.addEventListener("focusout", hide);
document.addEventListener("click", e => {
  const a = e.target.closest("abbr[data-tip]");
  if (a && a !== pinned) {
    show(a);
    pinned = a;
  } else hide();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape") hide();
});
addEventListener("scroll", hide, { passive: true });
