import assert from "node:assert/strict";
import { test } from "node:test";

import { GET as speech } from "@/app/api/tts/route";
import { BodyLimitError, readBytes } from "@/lib/server/body";
import { fetchWithTimeout, readJson } from "@/lib/server/http";
import { parseProviderRequest, takeRequestSlot } from "@/lib/server/request";
import { createLibreTranslateProvider } from "@/lib/translation/libretranslate";
import { lookupRequestSchema } from "@/lib/validation";

const input = { word: "żaba", sourceLanguage: "pl", targetLanguage: "de" };
function parse(body: string, headers: Record<string, string> = {}) {
  const request = new Request("https://app.example.test/", {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
  return parseProviderRequest(request, lookupRequestSchema);
}

test("accept a valid same-origin lookup and consistently reject bad inputs", async () => {
  const good = JSON.stringify(input);
  assert.deepEqual(await parse(good, { origin: "https://app.example.test" }), {
    ok: true,
    data: input,
  });
  const cases: [string, Record<string, string>, number][] = [
    ["{", {}, 400],
    ["{}", {}, 400],
    [good, { "Content-Type": "text/plain" }, 415],
    [good, { origin: "https://other.example.test" }, 403],
    [good, { "sec-fetch-site": "cross-site" }, 403],
    [good, { "content-length": "20000" }, 413],
    ["ż".repeat(9000), {}, 413],
  ];
  for (const [body, headers, status] of cases) {
    const result = await parse(body, headers);
    assert.ok(!result.ok);
    assert.equal(result.response.status, status);
    assert.equal(result.response.headers.get("cache-control"), "no-store");
  }
});

test("one process budget expires after 60 seconds with a positive retry delay", () => {
  const budget = { startedAt: 0, used: 0 };
  assert.equal(takeRequestSlot(budget, 1, 0), 0);
  assert.equal(takeRequestSlot(budget, 1, 59500), 1);
  assert.equal(takeRequestSlot(budget, 1, 60000), 0);
  assert.equal(takeRequestSlot(budget, 1, 60001), 60);
});

test("the byte cap applies to the whole stream and cancels oversized reads", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(2));
      controller.enqueue(new Uint8Array(3));
    },
    cancel() {
      cancelled = true;
    },
  });
  await assert.rejects(readBytes(body, 4, new AbortController().signal), BodyLimitError);
  assert.ok(cancelled);
});

test("abort a provider body after response headers arrive", async (t) => {
  const stop = new AbortController();
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream()));
  const result = await fetchWithTimeout("https://example.test/", { signal: stop.signal });
  const reading = readJson(result);
  stop.abort();
  await assert.rejects(reading, { code: "TIMEOUT" });
});

test("translate returns only controlled messages for provider failures", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "internal message" }));
  const provider = createLibreTranslateProvider("https://example.test");
  await assert.rejects(provider.translate("pies", "pl", "en"), {
    message: "LibreTranslate nie zwrócił tłumaczenia.",
  });
});

test("speech suffix and unsatisfiable ranges use the actual audio length", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(new Uint8Array([0, 1, 2, 3, 4]), {
        headers: { "content-type": "audio/mpeg" },
      }),
  );
  function get(range: string) {
    return speech(
      new Request("https://app.example.test/api/tts?language=en&text=dog", {
        headers: { range },
      }),
    );
  }
  const suffix = await get("bytes=-2");
  assert.equal(suffix.status, 206);
  assert.equal(suffix.headers.get("content-range"), "bytes 3-4/5");
  assert.equal(suffix.headers.get("cache-control"), "private, no-store");
  assert.deepEqual([...new Uint8Array(await suffix.arrayBuffer())], [3, 4]);
  assert.equal((await get("bytes=7-9")).status, 416);
});
