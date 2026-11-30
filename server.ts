// Dev: `bun run dev` (bundles + hot reloads index.html). Static build: `bun run build` -> dist/.
import index from "./index.html";
import methodology from "./methodology.html";

const data = (f: string) => Bun.file(`${import.meta.dir}/data/${f}`);

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    "/": index,
    "/methodology.html": methodology,
    "/data/boston_lai_tracts.geojson": () => new Response(data("boston_lai_tracts.geojson")),
    "/data/mbta_lines.geojson": () => new Response(data("mbta_lines.geojson")),
    "/data/gateway_cities.geojson": () => new Response(data("gateway_cities.geojson")),
    "/data/study_area.geojson": () => new Response(data("study_area.geojson")),
    "/data/housing_2026.json": () => new Response(data("housing_2026.json")),
  },
  development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
});

console.log(`H+T explorer on ${server.url}`);
