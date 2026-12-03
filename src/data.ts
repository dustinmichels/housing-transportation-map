// Kept apart from map.ts: the view configs load data, and state.ts imports them, so they must not import map.ts (cycle).
import type { Feature } from "../scripts/lib.ts";

export type Collection<P> = { type: "FeatureCollection"; features: Feature<P>[] };

export async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
