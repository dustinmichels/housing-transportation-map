// Dev: `bun run dev` (bundles + hot reloads index.html). Static build: `bun run build` -> dist/.
import { readdirSync } from "node:fs";
import index from "./index.html";
import methodology from "./methodology.html";

const DATA = `${import.meta.dir}/data`;

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    "/": index,
    "/methodology.html": methodology,
    "/cnt.html": index, // same page; app.ts picks the CNT view from the path
    // Same files `bun run build` copies to dist/data/.
    ...Object.fromEntries(readdirSync(DATA).map(f => [`/data/${f}`, () => new Response(Bun.file(`${DATA}/${f}`))])),
  },
  development: process.env.NODE_ENV !== "production" && { hmr: true, console: true },
});

console.log(`H+T explorer on ${server.url}`);
