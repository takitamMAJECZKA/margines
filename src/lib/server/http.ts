import { readBytes } from "./body";
import { ProviderRequestError } from "./errors";

interface TimedFetchOptions extends RequestInit {
  timeoutMs?: number;
}

const MAX_PROVIDER_BYTES = 2 * 1024 * 1024;
type ProviderResponse = Pick<Response, "ok" | "status" | "body"> & { signal: AbortSignal };

function timeoutError(): ProviderRequestError {
  return new ProviderRequestError(
    "TIMEOUT",
    "Zewnętrzna usługa odpowiada zbyt wolno. Spróbuj ponownie.",
  );
}

/** Keep the same deadline active through response consumption. */
export async function fetchWithTimeout(
  input: string | URL,
  { timeoutMs = 10_000, signal: external, ...init }: TimedFetchOptions = {},
): Promise<ProviderResponse> {
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = external ? AbortSignal.any([external, deadline]) : deadline;
  try {
    const response = await fetch(input, {
      ...init,
      cache: "no-store",
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      // Only status codes are used for provider errors.
      void response.body?.cancel().catch(() => undefined);
    }
    return { ok: response.ok, status: response.status, body: response.body, signal };
  } catch {
    if (signal.aborted) throw timeoutError();
    throw new ProviderRequestError(
      "UNAVAILABLE",
      "Nie udało się połączyć z zewnętrzną usługą.",
    );
  }
}

export async function readJson<T>({ body, signal }: ProviderResponse): Promise<T> {
  try {
    const bytes = await readBytes(body, MAX_PROVIDER_BYTES, signal);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    if (signal.aborted) throw timeoutError();
    throw new ProviderRequestError(
      "UNAVAILABLE",
      "Zewnętrzna usługa zwróciła nieprawidłową odpowiedź.",
    );
  }
}
