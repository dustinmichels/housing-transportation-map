// Bundler-handled imports in main.ts: a side-effect stylesheet, and a file imported `with { type: "file" }` as its URL.
declare module "*.css";
declare module "maplibre-gl/dist/maplibre-gl-worker.mjs" {
  const url: string;
  export default url;
}
