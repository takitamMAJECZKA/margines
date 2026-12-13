import { accountInfo, vaultRecord, type CloudRequest } from "./protocol";
import { z } from "zod";

export class CloudError extends Error {
  constructor(public readonly status: number, public readonly code?: string) {
    super(
      (
        {
          400: "Nieprawidłowy e-mail lub hasło.",
          422: "Nie udało się przetworzyć żądania.",
          428: "Najpierw potwierdź adres e-mail. Wyślij ponownie wiadomość weryfikacyjną.",
          401: "Zaloguj się ponownie, żeby wznowić synchronizację.",
          403: "Konto lub adres aplikacji się zmieniły. Zaloguj się ponownie.",
          409: "Dane na drugim urządzeniu się zmieniły. Ponów synchronizację.",
          413: "Dane przekraczają limit chmury (3 MB). Pobierz kopię na urządzenie.",
          429: "Za dużo prób. Odczekaj chwilę przed następną próbą.",
          502: "Nie można połączyć się z kontem. Sprawdź połączenie i konfigurację Supabase.",
          503: "Konta wymagają konfiguracji Supabase na serwerze. Nadal możesz korzystać ze słownika lokalnie.",
        } as Record<number, string>
      )[status] ?? "Połączenie z chmurą jest niedostępne. Dane pozostają na urządzeniu.",
    );
    if (code === "EMAIL_NOT_AUTHORIZED")
      this.message =
        "Domyślna poczta Supabase wysyła tylko do adresów zespołu projektu.";
    if (code === "WEAK_PASSWORD")
      this.message = "Hasło jest zbyt słabe. Wybierz dłuższe i trudniejsze do odgadnięcia.";
    if (code === "EMAIL_NOT_CONFIRMED")
      this.message = "Potwierdź adres e-mail, aby zalogować się hasłem.";
  }
}

export async function cloud(input: CloudRequest): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch("/api/account", {
      method: "POST",
      body: JSON.stringify(input),
      headers: { "Content-Type": "application/json", "X-Margines": "1" },
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new CloudError(0);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new CloudError(
      response.status,
      body && typeof body.code === "string" ? body.code : undefined,
    );
  }
  return response.json();
}

export async function currentAccount() {
  return accountInfo.parse(await cloud({ action: "status" }));
}

export async function exchangeAuthCode(code: string) {
  return z.object({ recovery: z.boolean() }).parse(await cloud({ action: "exchange", code }));
}

export const transport = {
  async read(owner: string, full: boolean) {
    return vaultRecord.nullable().parse(await cloud({ action: "read", owner, full }));
  },
  async write(owner: string, expected: number, payload: string) {
    const reply = z
      .object({ revision: z.number() })
      .parse(await cloud({ action: "write", owner, expected, payload }));
    if (reply.revision !== expected + 1) throw new CloudError(409);
  },
};
