import { cloudRequest, ENCODED_LIMIT } from "./protocol";

const MAX_BODY = ENCODED_LIMIT + 1024;
export function appOrigin(request: Request, configured?: string) {
  const origin = request.headers.get("origin");
  const source = request.headers.get("sec-fetch-site");
  if (
    !origin ||
    (source && source !== "same-origin") ||
    request.headers.get("x-margines") !== "1"
  )
    return null;
  try {
    const url = new URL(origin);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      url.origin !== origin ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    )
      return null;
    const expected = configured ? new URL(configured).origin : new URL(request.url).origin;
    return expected === origin ? url : null;
  } catch {
    return null;
  }
}

export async function parseBody(request: Request) {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json" ||
    !request.body ||
    Number(request.headers.get("content-length")) > MAX_BODY
  )
    return null;
  const reader = request.body.getReader();
  let expired = false;
  const timeout = setTimeout(() => {
    expired = true;
    void reader.cancel().catch(() => {});
  }, 15000);
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0;
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    if (expired || request.signal.aborted) return null;
    const result = cloudRequest.safeParse(JSON.parse(text + decoder.decode()));
    return result.success ? result.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    reader.releaseLock();
  }
}
