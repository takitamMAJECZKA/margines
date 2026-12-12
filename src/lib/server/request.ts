import type { ZodType } from "zod";
import { BodyLimitError, readBytes } from "./body";

const MAX_JSON = 16 * 1024;
const WINDOW_MS = 60_000;

function reject(status: number, error: string, extra: Record<string, string> = {}) {
  return Response.json(
    { error, code: status === 429 ? "RATE_LIMITED" : "BAD_REQUEST" },
    {
      status,
      headers: { "Cache-Control": "no-store", ...extra },
    },
  );
}

// Share a budget between handlers in one process. No client identifiers or
// forwarded addresses are stored. Multi-instance limits belong at the host.
type WindowBudget = { startedAt: number; used: number };
const runtime = globalThis as typeof globalThis & { marginesBudget?: WindowBudget };

export function takeRequestSlot(budget: WindowBudget, limit: number, now: number): number {
  const age = now - budget.startedAt;
  if (age >= WINDOW_MS || age < 0) {
    budget.startedAt = now;
    budget.used = 0;
  }
  if (budget.used >= limit) return Math.ceil((WINDOW_MS - (now - budget.startedAt)) / 1000);
  budget.used++;
  return 0;
}

export function checkProviderRequest(request: Request): Response | null {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (
    (site && site !== "same-origin" && site !== "none") ||
    (!site && origin && origin !== new URL(request.url).origin)
  ) {
    return reject(403, "Żądanie spoza aplikacji.");
  }

  const configured = Number(process.env.API_REQUESTS_PER_MINUTE);
  const limit = Number.isSafeInteger(configured) && configured > 0 ? configured : 120;
  const now = Date.now();
  const budget = (runtime.marginesBudget ??= { startedAt: now, used: 0 });
  const retry = takeRequestSlot(budget, limit, now);
  if (!retry) return null;
  return reject(429, "Limit zapytań został osiągnięty. Spróbuj za chwilę.", {
    "Retry-After": String(retry),
  });
}

export async function parseProviderRequest<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const denied = checkProviderRequest(request);
  if (denied) return { ok: false, response: denied };
  const mime = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mime !== "application/json") {
    return { ok: false, response: reject(415, "Wymagany format JSON.") };
  }
  const deadline = AbortSignal.timeout(10_000);
  let input: unknown;
  try {
    if (Number(request.headers.get("content-length")) > MAX_JSON) throw new BodyLimitError();
    const bytes = await readBytes(
      request.body,
      MAX_JSON,
      AbortSignal.any([request.signal, deadline]),
    );
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (cause) {
    if (cause instanceof BodyLimitError) {
      return { ok: false, response: reject(413, "Za dużo danych w żądaniu.") };
    }
    if (deadline.aborted) {
      return { ok: false, response: reject(408, "Przekroczono czas odczytu żądania.") };
    }
    return { ok: false, response: reject(400, "Nieprawidłowe dane wejściowe.") };
  }
  const result = schema.safeParse(input);
  if (!result.success) {
    return { ok: false, response: reject(400, "Sprawdź dane wejściowe.") };
  }
  return { ok: true, data: result.data };
}
