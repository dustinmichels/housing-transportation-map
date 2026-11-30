// Dev: `bun run dev` (bundles + hot reloads index.html). Static build: `bun run build` -> dist/.
import index from "./index.html";
import methodology from "./methodology.html";

const geojson = Bun.file(`${import.meta.dir}/data/boston_lai_tracts.geojson`);

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    "/": index,
    "/methodology.html": methodology,
    "/data/boston_lai_tracts.geojson": () => new Response(geojson),
  },
  development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
});

console.log(`H+T explorer on ${server.url}`);
