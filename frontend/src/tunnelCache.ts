export const TUNNEL_CACHE = "passshift-tunnel-v1";

export interface TunnelKeyInput {
  mode: string;
  runTimeUtc: string;
  windowDate: string;
  slot: number;
  vehicle: string;
  lang: "en" | "hi";
}

export type TunnelCacheState = "ready" | "missing" | "unsupported";

export function tunnelKeys(input: TunnelKeyInput, origin = typeof location === "undefined" ? "http://localhost" : location.origin) {
  const prefix = origin.replace(/\/$/, "") + "/__passshift_tunnel__/"
    + [input.mode, input.runTimeUtc, input.windowDate, input.slot, input.vehicle].join("/");
  return {
    snapshot: prefix + "/forecast.json",
    audio: prefix + "/brief-" + input.lang + ".mp3"
  };
}

export async function readTunnelCache(input: TunnelKeyInput): Promise<TunnelCacheState> {
  if (typeof caches === "undefined") return "unsupported";
  try {
    const cache = await caches.open(TUNNEL_CACHE);
    const keys = tunnelKeys(input);
    const [snapshot, audio] = await Promise.all([cache.match(keys.snapshot), cache.match(keys.audio)]);
    return snapshot && audio ? "ready" : "missing";
  } catch {
    return "unsupported";
  }
}

export async function storeTunnelCache(input: TunnelKeyInput, snapshot: unknown, audioUrl: string): Promise<TunnelCacheState> {
  if (typeof caches === "undefined") return "unsupported";
  const audio = await fetch(audioUrl, { cache: "no-store" });
  if (!audio.ok) throw new Error("Audio blob unavailable");
  const blob = await audio.blob();
  const cache = await caches.open(TUNNEL_CACHE);
  const keys = tunnelKeys(input);
  await cache.put(keys.snapshot, new Response(JSON.stringify(snapshot), {
    headers: { "Content-Type": "application/json" }
  }));
  await cache.put(keys.audio, new Response(blob, {
    headers: { "Content-Type": blob.type || "audio/mpeg" }
  }));
  return "ready";
}
