// Use JSON's own property ordering for array-index keys, even in sorted objects.
// This preserves the bytes used by previously sealed decisions.
export function canonicalJson(value: unknown): string {
  const json = JSON.stringify(value, (_, entry: unknown) => {
    if (entry === undefined || typeof entry === "function" || typeof entry === "symbol" ||
        (typeof entry === "number" && !Number.isFinite(entry))) {
      throw new Error("Invalid evidence");
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
    const record = entry as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
  });
  if (json === undefined) throw new Error("Invalid evidence");
  return json;
}

export function canonicalBytes(value: unknown) {
  return new TextEncoder().encode(canonicalJson(value));
}

type Sha256 = {
  digest(algorithm: "SHA-256", data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer>;
};

export async function digestWeb(value: unknown, subtle: Sha256 = globalThis.crypto.subtle) {
  const hash = await subtle.digest("SHA-256", canonicalBytes(value));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}
