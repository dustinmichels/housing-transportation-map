import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// Dev serves data/ from the project root; `bun run build` copies the GeoJSON to dist/data/.
export default defineConfig({
  plugins: [vue()],
  build: { rollupOptions: { input: ["index.html", "methodology.html"] } },
});
