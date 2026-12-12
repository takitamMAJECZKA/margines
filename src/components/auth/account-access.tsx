"use client";

import { useEffect, useRef, useState } from "react";
import { Cloud, Mail, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { db } from "@/db";
import { makeBackup, validateBackup, BackupError } from "@/db/backup";
import { AccountInUse, openAccount, type SyncSession } from "@/db/sync";
import { DEFAULT_USER_PREFERENCES, readUserPreferences } from "@/lib/user-preferences";
import { cloud, CloudError, currentAccount } from "@/lib/cloud/client";
import type { AccountInfo } from "@/lib/cloud/protocol";
import { EncryptionError } from "@/lib/crypto/envelope";
import type { Credential } from "@/lib/crypto/recovery";
import { PassphraseForm } from "./passphrase-form";

export const ACTIVE_OWNER = "margines:active-owner";
export const LOCK = "margines:lock";

export function leaveAccount() {
  localStorage.removeItem(ACTIVE_OWNER);
  localStorage.setItem(LOCK, Date.now().toString());
  window.location.replace("/");
}

export function AccountAccess({
  remembered,
  onOpen,
}: {
  remembered: string | null;
  onOpen: (session: SyncSession, email: string) => void;
}) {
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [step, setStep] = useState<"loading" | "email" | "code" | "key" | "offline" | "error">(
    "loading",
  );
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState("empty");
  const [guest, setGuest] = useState(false);
  const token = useRef<HTMLInputElement>(null);

  async function identify() {
    let logoutFailed = null;
    try {
      logoutFailed = sessionStorage.getItem("margines:logout-failed");
      sessionStorage.removeItem("margines:logout-failed");
      // Check availability before creating an account or changing the active store.
      localStorage.getItem(ACTIVE_OWNER);
    } catch {
      setStep("error");
      setError(
        "Dostęp do konta wymaga pamięci przeglądarki. Zezwól na zapisywanie danych tej witryny.",
      );
      return;
    }
    setError(
      logoutFailed
        ? "Zablokowano bazę na urządzeniu. Nie udało się wylogować z serwera. Połącz się i ponów wylogowanie."
        : "",
    );
    try {
      const data = await currentAccount();
      setAccount(data);
      setSource(data.legacy ? "legacy" : "empty");
      setGuest(
        !data.vault &&
          !data.legacy &&
          !!(await db.dictionaries.count()) &&
          !localStorage.getItem("margines:cloud-owner"),
      );
      setStep("key");
    } catch (cause) {
      if (cause instanceof CloudError && cause.status === 401) {
        setStep("email");
        return;
      }
      if (remembered && cause instanceof CloudError && [0, 502, 503].includes(cause.status)) {
        setStep("offline");
        return;
      }
      setStep("error");
      setError(cause instanceof CloudError ? cause.message : "Nie udało się otworzyć konta.");
    }
  }

  useEffect(() => {
    // Delay the request until the current mount is committed, including in StrictMode.
    const id = setTimeout(() => void identify(), 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remembered]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof CloudError ||
          cause instanceof AccountInUse ||
          cause instanceof EncryptionError ||
          cause instanceof BackupError
          ? cause.message
          : "Nie udało się otworzyć konta. Sprawdź połączenie i wolne miejsce.",
      );
    } finally {
      setBusy(false);
    }
  }
  const create = step === "key" && !!account && !account.vault;
  function submit(passphrase: Credential) {
    void run(async () => {
      const owner = step === "offline" ? remembered : account?.owner;
      if (!owner) return;
      const initial = !create
        ? undefined
        : source === "legacy"
          ? validateBackup(await cloud({ action: "legacy", owner }))
          : source === "guest"
            ? await makeBackup(readUserPreferences(), null)
            : validateBackup(
                {
                  format: "margines",
                  version: 1,
                  exportedAt: Date.now(),
                  dictionaries: [],
                  words: [],
                  sets: [],
                  setWords: [],
                  reviews: [],
                  preferences: DEFAULT_USER_PREFERENCES,
                  selectedDictionaryId: null,
                },
                true,
              );
      const session = await openAccount({
        owner,
        passphrase,
        initial,
        offline: step === "offline",
      });
      localStorage.setItem(ACTIVE_OWNER, owner);
      onOpen(session, account?.email ?? "Konto na tym urządzeniu");
    });
  }
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
      <div className="mb-6 flex items-center gap-2 text-sm font-medium text-primary">
        <Cloud className="size-5" /> Margines
      </div>
      <h1 className="font-display text-4xl font-medium tracking-tight">
        {step === "key"
          ? create
            ? "Włącz synchronizację"
            : "Odblokuj słownik"
          : step === "offline"
            ? "Dostęp offline"
            : step === "code"
              ? "Sprawdź pocztę"
              : "Twoje konto"}
      </h1>
      <section className="mt-5 grid gap-4 rounded-2xl border bg-card p-5 shadow-card">
        {step === "loading" && <p role="status">Sprawdzam konto…</p>}
        {(step === "email" || step === "code") && (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                if (step === "email") {
                  await cloud({ action: "code", email: email.trim() });
                  setStep("code");
                } else {
                  const value = token.current!.value;
                  token.current!.value = "";
                  await cloud({ action: "verify", email: email.trim(), token: value });
                  await identify();
                }
              });
            }}
          >
            {step === "email" ? (
              <>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Wpisz adres e-mail, żeby się zalogować lub założyć konto. Otrzymasz
                  jednorazowy kod.
                </p>
                <label className="grid gap-1 text-sm font-medium">
                  Adres e-mail
                  <Input
                    required
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    maxLength={254}
                    disabled={busy}
                  />
                </label>
              </>
            ) : (
              <>
                <p className="break-words text-sm text-muted-foreground">
                  Wpisz kod wysłany na <strong>{email}</strong>. Sprawdź też folder ze spamem.
                </p>
                <label className="grid gap-1 text-sm font-medium">
                  Kod z e-maila
                  <Input
                    ref={token}
                    required
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    pattern="[0-9]{6,10}"
                    maxLength={10}
                    disabled={busy}
                  />
                </label>
              </>
            )}
            <Button type="submit" disabled={busy}>
              <Mail />
              {busy ? "Proszę czekać…" : step === "email" ? "Wyślij kod" : "Potwierdź kod"}
            </Button>
            {step === "code" && (
              <Button
                variant="ghost"
                type="button"
                disabled={busy}
                onClick={() => {
                  setStep("email");
                  setError("");
                }}
              >
                Zmień adres lub wyślij ponownie
              </Button>
            )}
          </form>
        )}
        {(step === "key" || step === "offline") && (
          <>
            <p className="flex items-start gap-2 break-all text-sm font-semibold">
              <ShieldCheck className="size-5 shrink-0 text-primary" />
              {account?.email ?? "Ostatnie konto na tym urządzeniu"}
            </p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {step === "offline"
                ? "Bez połączenia możesz otworzyć wcześniej zapisane dane. Synchronizacja poczeka na powrót sieci."
                : create
                  ? "Ustal oddzielną frazę do szyfrowania słowników i postępu. Podasz ją także na innych urządzeniach."
                  : "Podaj frazę szyfrującą tego konta. Kod e-mail nie zastąpi frazy."}
            </p>
            {create && account?.legacy && (
              <p className="rounded-xl border p-3 text-sm">
                Znaleźliśmy dane starszego konta. Pobierzemy je i zaszyfrujemy w przeglądarce.
                Oryginał pozostanie w dotychczasowych tabelach do czasu usunięcia przez
                administratora.
              </p>
            )}
            {create && guest && (
              <label className="flex items-start gap-3 rounded-xl border p-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 accent-primary"
                  checked={source === "guest"}
                  onChange={(e) => setSource(e.target.checked ? "guest" : "empty")}
                  disabled={busy}
                />
                Skopiuj moje lokalne słowniki, historię i ustawienia na to konto. Oryginały
                pozostaną w trybie lokalnym.
              </label>
            )}
            <p className="text-xs leading-relaxed text-muted-foreground">
              Dane konta są szyfrowane także na tym urządzeniu. W trybie lokalnym bez konta
              dane pozostają jawne.
            </p>
            <PassphraseForm
              create={create}
              canEnroll={create || (step === "key" && account?.vault?.hasRecovery === false)}
              canRecover={step === "offline" || !!account?.vault?.hasRecovery}
              busy={busy}
              onSubmit={submit}
              submitLabel={create ? "Utwórz zaszyfrowany słownik" : "Odblokuj"}
            />
            {step === "key" && (
              <Button
                variant="outline"
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await cloud({ action: "logout" });
                    leaveAccount();
                  })
                }
              >
                Wyloguj
              </Button>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {step === "error" && (
          <Button variant="outline" disabled={busy} onClick={() => void run(identify)}>
            Spróbuj ponownie
          </Button>
        )}
      </section>
      <Button className="mt-4" variant="ghost" disabled={busy} onClick={leaveAccount}>
        Korzystaj lokalnie bez konta
      </Button>
    </main>
  );
}
