import { describe, expect, test } from "vitest";
import { createFetchHttpGet } from "../../src/map/http-get.js";

const fakeFetch = (res: Response | (() => Promise<Response>)): typeof fetch =>
  (async () => (typeof res === "function" ? res() : res)) as unknown as typeof fetch;

const sized = (n: number, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(n).fill(7), { status: 200, headers });

describe("createFetchHttpGet", () => {
  test("returns status, content type and bytes", async () => {
    const get = createFetchHttpGet(fakeFetch(sized(3, { "content-type": "image/png" })));
    const res = await get("https://registry.npmjs.org/x/1.0.0");
    expect(res?.status).toBe(200);
    expect(res?.contentType).toBe("image/png");
    expect([...(res?.body ?? [])]).toEqual([7, 7, 7]);
  });

  test("passes redirect:follow and an abort signal", async () => {
    let seen: RequestInit | undefined;
    const f = (async (_u: unknown, init?: RequestInit) => {
      seen = init;
      return sized(1);
    }) as unknown as typeof fetch;
    await createFetchHttpGet(f)("https://registry.npmjs.org/x");
    expect(seen?.redirect).toBe("follow");
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
  });

  test("avatar host is capped at 65537 bytes", async () => {
    const url = "https://avatars.githubusercontent.com/o?s=64";
    expect(await createFetchHttpGet(fakeFetch(sized(65537)))(url)).not.toBeNull();
    expect(await createFetchHttpGet(fakeFetch(sized(65538)))(url)).toBeNull();
  });

  test("other hosts are capped at 1048576 bytes", async () => {
    const url = "https://registry.npmjs.org/x/1.0.0";
    expect(await createFetchHttpGet(fakeFetch(sized(1048576)))(url)).not.toBeNull();
    expect(await createFetchHttpGet(fakeFetch(sized(1048577)))(url)).toBeNull();
    // 65538 is fine for a non-avatar host
    expect(await createFetchHttpGet(fakeFetch(sized(65538)))(url)).not.toBeNull();
  });

  test("an over-cap body is abandoned while streaming, even without content-length", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(40000));
      },
    });
    const get = createFetchHttpGet(fakeFetch(new Response(stream, { status: 200 })));
    expect(await get("https://avatars.githubusercontent.com/o")).toBeNull();
    expect(pulled).toBeLessThan(10);
  });

  test("a declared content-length over the cap is rejected", async () => {
    const res = sized(10, { "content-length": "999999" });
    expect(
      await createFetchHttpGet(fakeFetch(res))("https://avatars.githubusercontent.com/o"),
    ).toBe(null);
  });

  test("abort / timeout / network errors yield null", async () => {
    const abort = fakeFetch(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    expect(await createFetchHttpGet(abort)("https://registry.npmjs.org/x")).toBeNull();
    const boom = fakeFetch(async () => {
      throw new Error("boom");
    });
    expect(await createFetchHttpGet(boom)("https://registry.npmjs.org/x")).toBeNull();
  });
});
