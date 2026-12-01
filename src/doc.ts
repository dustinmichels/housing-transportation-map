import katex from "katex";
import { ArrowLeft, createIcons } from "lucide";
import type { Feature, Tract } from "../scripts/lib.ts";
import "./hint.ts";
import { BOSTON } from "./model.ts";

createIcons({ icons: { ArrowLeft } });
// MathML output: browsers render it natively, so no KaTeX CSS or fonts (1.4 MB inlined) are bundled.
for (const el of document.querySelectorAll<HTMLElement>(".tex, .math"))
  katex.render(el.textContent!, el, { displayMode: el.classList.contains("math"), output: "mathml", throwOnError: false });

// Locator map for the methodology page: the 904 Boston-region tracts, shaded by county, drawn as plain SVG.
const COUNTIES: Record<string, string> = { "017": "Middlesex", "025": "Suffolk", "009": "Essex", "021": "Norfolk", "023": "Plymouth" };
const FILLS: Record<string, string> = { "009": "#d7e1d1", "017": "#c7d5c0", "021": "#dbe4d5", "023": "#cbd8c4", "025": "#b4c6ac" };
const W = 720;
const BOSTON_XY = [-71.0589, 42.3601];

// Only the methodology page has the locator map; other doc pages share the tooltips below.
// Not awaited: a failed data fetch must not stop the tooltips below from loading.
const svg = document.getElementById("tracts");
if (svg)
  drawLocator(svg).catch(err => {
    console.error(err);
    svg.replaceWith(
      Object.assign(document.createElement("p"), { className: "note", textContent: "Locator map unavailable. Reload to try again." }),
    );
  });

async function drawLocator(svg: Element) {
  const r = await fetch("data/lai_tracts.geojson");
  if (!r.ok) throw new Error(`lai_tracts.geojson: HTTP ${r.status}`);
  const all: Feature<Tract>[] = (await r.json()).features;
  const features = all.filter(f => f.properties.region === BOSTON);
  const polys = (f: Feature<Tract>) =>
    (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][][];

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
  const px = ([x, y]: number[]) => [(x - x0) * kx * s, (y1 - y) * s];
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

  const d: Record<string, string> = {},
    sum: Record<string, number[]> = {},
    n: Record<string, number> = {};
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
  const el = (tag: string, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text) e.textContent = text;
    return svg.appendChild(e);
  };
  for (const c of Object.keys(COUNTIES))
    el("path", { d: d[c], fill: FILLS[c], stroke: "#f9fbf7", "stroke-width": 0.5, "fill-rule": "evenodd" });
  // Labels at the mean of tract anchor points; Suffolk sits under the Boston marker, so nudge it.
  for (const [c, name] of Object.entries(COUNTIES)) {
    const [lx, ly] = [sum[c][0] / n[c], sum[c][1] / n[c] + (c === "025" ? 26 : 0)];
    const t = el("text", { x: lx.toFixed(0), y: ly.toFixed(0), "text-anchor": "middle", class: "county-label" }, name + " ");
    const sp = document.createElementNS(ns, "tspan");
    sp.setAttribute("class", "n");
    sp.textContent = String(n[c]);
    t.appendChild(sp);
  }
  const [bx, by] = px(BOSTON_XY);
  el("circle", { cx: bx.toFixed(1), cy: by.toFixed(1), r: 3, class: "city" });
  el("text", { x: (bx + 7).toFixed(1), y: (by - 6).toFixed(1), class: "city-label" }, "Boston");
}

// Contents rail: mark the section currently crossing the upper part of the viewport.
const links = new Map([...document.querySelectorAll<HTMLAnchorElement>(".contents a")].map(a => [a.hash.slice(1), a]));
const spy = new IntersectionObserver(
  entries => {
    for (const e of entries)
      if (e.isIntersecting)
        for (const [id, a] of links)
          id === e.target.id ? a.setAttribute("aria-current", "location") : a.removeAttribute("aria-current");
  },
  { rootMargin: "-20% 0px -75% 0px" },
);
for (const id of links.keys()) spy.observe(document.getElementById(id)!);

// Acronym tooltips: wrap every glossary term in page text with <abbr>; one shared tip shows instantly on hover, focus or click.
const ACRONYMS: Record<string, string> = {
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
const walker = document.createTreeWalker(document.querySelector(".page")!, NodeFilter.SHOW_TEXT, {
  acceptNode: t => (t.parentElement!.closest("code, svg, abbr, title, .katex") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
});
const texts: Text[] = [];
while (walker.nextNode()) if ((walker.currentNode as Text).data.search(re) >= 0) texts.push(walker.currentNode as Text);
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
