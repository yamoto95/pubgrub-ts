import type { HttpGet } from "./icons.js";

const AVATAR_HOST = "avatars.githubusercontent.com";
const AVATAR_CAP = 65537;
const DEFAULT_CAP = 1048576;
const TIMEOUT_MS = 10_000;

/**
 * `fetch`-based {@link HttpGet}: follows redirects, times out after 10 s, and stops
 * reading once the body exceeds its cap (an over-cap body yields `null`). Never throws.
 */
export function createFetchHttpGet(fetchImpl: typeof fetch = fetch): HttpGet {
  return async (url) => {
    try {
      const cap = new URL(url).hostname === AVATAR_HOST ? AVATAR_CAP : DEFAULT_CAP;
      const res = await fetchImpl(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > cap) {
        await res.body?.cancel();
        return null;
      }
      const chunks: Uint8Array[] = [];
      let total = 0;
      if (res.body !== null) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.length;
          if (total > cap) {
            await reader.cancel();
            return null;
          }
          chunks.push(value);
        }
      }
      const body = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        body.set(c, offset);
        offset += c.length;
      }
      return { status: res.status, contentType: res.headers.get("content-type"), body };
    } catch {
      return null;
    }
  };
}
