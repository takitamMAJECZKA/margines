"use client";

import { useEffect, useState } from "react";
import { Cloud, Mail, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { z } from "zod";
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
  const [step, setStep] = useState<
    "loading" | "auth" | "verify" | "recovery" | "password-reset" | "key" | "offline" | "error"
  >("loading");
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [verificationEmailSent, setVerificationEmailSent] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState("empty");
  const [guest, setGuest] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => {
      if (window.location.pathname === "/signup") setAuthMode("signup");
      const search = new URLSearchParams(window.location.search);
      if (search.get("verified") === "1")
        setNotice("Adres e-mail potwierdzony. Zaloguj się hasłem.");
      else if (search.get("passwordUpdated") === "1")
        setNotice("Hasło zostało zmienione. Zaloguj się nowym hasłem.");
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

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
      if (new URLSearchParams(window.location.search).get("reset") === "1") {
        setStep("password-reset");
        return;
      }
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
        setStep("auth");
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
    setNotice("");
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
            : step === "verify"
              ? "Potwierdź e-mail"
            : step === "recovery"
              ? "Sprawdź pocztę"
              : step === "password-reset"
                ? "Ustaw nowe hasło"
              : "Twoje konto"}
      </h1>
      <section className="mt-5 grid gap-4 rounded-2xl border bg-card p-5 shadow-card">
        {step === "loading" && <p role="status">Sprawdzam konto…</p>}
        {step === "auth" && (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (authMode === "signup" && password !== passwordConfirmation) {
                setError("Wpisane hasła nie są takie same.");
                return;
              }
              void run(async () => {
                if (authMode === "signup") {
                  const result = z
                    .object({ verified: z.boolean() })
                    .parse(
                      await cloud({
                        action: "signup",
                        email: email.trim(),
                        password,
                      }),
                    );
                  setPassword("");
                  setPasswordConfirmation("");
                  if (result.verified) {
                    await identify();
                  } else {
                    setVerificationEmailSent(true);
                    setStep("verify");
                  }
                  return;
                }
                try {
                  await cloud({ action: "login", email: email.trim(), password });
                } catch (cause) {
                  if (cause instanceof CloudError && cause.code === "EMAIL_NOT_CONFIRMED") {
                    setVerificationEmailSent(false);
                    setPassword("");
                    setStep("verify");
                    return;
                  }
                  throw cause;
                }
                setPassword("");
                await identify();
              });
            }}
          >
            <p className="text-sm leading-relaxed text-muted-foreground">
              {authMode === "login"
                ? "Zaloguj się adresem e-mail i hasłem."
                : "Utwórz konto. Wyślemy link, aby potwierdzić Twój adres e-mail."}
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
            <label className="grid gap-1 text-sm font-medium">
              Hasło
              <Input
                required
                type="password"
                autoComplete={authMode === "signup" ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                maxLength={128}
                disabled={busy}
              />
            </label>
            {authMode === "signup" && (
              <label className="grid gap-1 text-sm font-medium">
                Powtórz hasło
                <Input
                  required
                  type="password"
                  autoComplete="new-password"
                  value={passwordConfirmation}
                  onChange={(e) => setPasswordConfirmation(e.target.value)}
                  minLength={8}
                  maxLength={128}
                  disabled={busy}
                />
              </label>
            )}
            <Button type="submit" disabled={busy}>
              <Mail />
              {busy
                ? "Proszę czekać…"
                : authMode === "login"
                  ? "Zaloguj się"
                  : "Utwórz konto"}
            </Button>
            <Button
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => {
                setAuthMode(authMode === "login" ? "signup" : "login");
                setPassword("");
                setPasswordConfirmation("");
                setError("");
              }}
            >
              {authMode === "login" ? "Nie masz konta? Utwórz konto" : "Masz konto? Zaloguj się"}
            </Button>
            {authMode === "login" && (
              <Button
                variant="ghost"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!email.trim()) {
                    setError("Najpierw wpisz adres e-mail.");
                    return;
                  }
                  void run(async () => {
                    await cloud({ action: "password-reset", email: email.trim() });
                    setStep("recovery");
                  });
                }}
              >
                Nie pamiętasz hasła? Ustaw nowe
              </Button>
            )}
          </form>
        )}
        {step === "verify" && (
          <div className="grid gap-4">
            <p className="break-words text-sm leading-relaxed text-muted-foreground">
              {verificationEmailSent
                ? "Wysłaliśmy link potwierdzający na "
                : "Ten adres nie jest jeszcze potwierdzony. Wyślij link weryfikacyjny na "}
              <strong>{email}</strong>. Otwórz go w tej samej przeglądarce, w której rozpoczęto
              rejestrację. Po potwierdzeniu wróć do Marginesu i zaloguj się hasłem. Sprawdź też
              folder ze spamem.
            </p>
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await cloud({ action: "resend-confirmation", email: email.trim() });
                  setVerificationEmailSent(true);
                  setNotice("Wysłaliśmy ponownie link potwierdzający.");
                })
              }
            >
              <Mail />
              {busy ? "Proszę czekać…" : "Wyślij link weryfikacyjny ponownie"}
            </Button>
            <Button
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => {
                setStep("auth");
                setAuthMode("login");
                setPassword("");
                setPasswordConfirmation("");
                setError("");
              }}
            >
              Wróć do logowania lub zmień adres
            </Button>
            {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
          </div>
        )}
        {step === "recovery" && (
          <div className="grid gap-4">
            <p className="break-words text-sm leading-relaxed text-muted-foreground">
              Jeśli konto dla adresu <strong>{email}</strong> istnieje, wysłaliśmy link do
              ustawienia hasła. Otwórz go w tej samej przeglądarce, w której rozpoczęto tę
              operację. Po powrocie ustawisz nowe hasło.
            </p>
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await cloud({ action: "password-reset", email: email.trim() });
                  setNotice("Wysłaliśmy ponownie link do ustawienia hasła.");
                })
              }
            >
              <Mail />
              {busy ? "Proszę czekać…" : "Wyślij link ponownie"}
            </Button>
            <Button
              variant="ghost"
              type="button"
              disabled={busy}
              onClick={() => {
                setStep("auth");
                setAuthMode("login");
                setPassword("");
                setError("");
              }}
            >
              Wróć do logowania
            </Button>
            {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
          </div>
        )}
        {step === "password-reset" && (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (password !== passwordConfirmation) {
                setError("Wpisane hasła nie są takie same.");
                return;
              }
              void run(async () => {
                await cloud({ action: "update-password", password });
                await cloud({ action: "logout" });
                window.location.replace("/login?passwordUpdated=1");
              });
            }}
          >
            <p className="text-sm leading-relaxed text-muted-foreground">
              Ustaw nowe hasło. Będzie potrzebne przy następnym logowaniu.
            </p>
            <label className="grid gap-1 text-sm font-medium">
              Nowe hasło
              <Input
                required
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                maxLength={128}
                disabled={busy}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Powtórz nowe hasło
              <Input
                required
                type="password"
                autoComplete="new-password"
                value={passwordConfirmation}
                onChange={(e) => setPasswordConfirmation(e.target.value)}
                minLength={8}
                maxLength={128}
                disabled={busy}
              />
            </label>
            <Button type="submit" disabled={busy}>
              {busy ? "Proszę czekać…" : "Zapisz nowe hasło"}
            </Button>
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
                  : "Podaj frazę szyfrującą tego konta. Link e-mail nie zastąpi frazy."}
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
        {notice && step === "auth" && (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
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
