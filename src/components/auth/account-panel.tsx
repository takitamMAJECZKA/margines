"use client";

import { useState } from "react";
import { Cloud, LockKeyhole, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Resolution } from "@/db/sync";
import { useCloud } from "./cloud-provider";

export function LoginButton() {
  return (
    <Button
      className="mt-4"
      onClick={() => {
        // A new document isolates any outstanding writes in the guest workspace.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/login");
      }}
    >
      Zaloguj się lub załóż konto
    </Button>
  );
}

export function AccountPanel() {
  const account = useCloud();
  const [choice, setChoice] = useState<Resolution | null>(null);
  return (
    <section
      className="rounded-2xl border bg-card p-4 shadow-card sm:p-5"
      aria-labelledby="account-heading"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Cloud className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 className="font-display text-lg font-medium" id="account-heading">
            Konto i synchronizacja
          </h2>
          {account ? (
            <p className="break-all text-sm text-muted-foreground">{account.email}</p>
          ) : (
            <p className="text-sm leading-relaxed text-muted-foreground">
              Ucz się na kilku urządzeniach. Słowa i postęp są szyfrowane przed wysłaniem.
            </p>
          )}
        </div>
      </div>
      {!account ? (
        <LoginButton />
      ) : (
        <>
          <p className="mt-4 text-sm" role="status">
            {account.busy ? "Trwa synchronizacja…" : account.status}
          </p>
          {account.error && (
            <p className="mt-2 text-sm text-destructive" role="alert">
              {account.error}
            </p>
          )}
          {account.conflict && (
            <div className="my-3 grid gap-3 rounded-xl border p-3 text-sm">
              <p>
                Wersja lokalna zawiera {account.conflict.local} słów, a w chmurze jest ich{" "}
                {account.conflict.remote}. Decyzja dotyczy całej kolekcji. Przed zastąpieniem
                pobierz lokalną kopię poniżej.
              </p>
              {!choice ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setChoice("local")}>
                    Zachowaj lokalną
                  </Button>
                  <Button variant="outline" onClick={() => setChoice("remote")}>
                    Zachowaj z chmury
                  </Button>
                </div>
              ) : (
                <>
                  <strong>
                    {choice === "local"
                      ? "Zastąpić dane w chmurze danymi z tego urządzenia?"
                      : "Zastąpić dane na urządzeniu wersją z chmury?"}
                  </strong>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={account.busy}
                      variant="outline"
                      onClick={() => setChoice(null)}
                    >
                      Anuluj
                    </Button>
                    <Button
                      disabled={account.busy}
                      onClick={() => {
                        account.sync(choice);
                        setChoice(null);
                      }}
                    >
                      Potwierdzam zastąpienie
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {!account.conflict && (
              <Button disabled={account.busy} onClick={() => account.sync()}>
                <RefreshCw />
                Synchronizuj teraz
              </Button>
            )}
            <Button variant="outline" onClick={account.lock}>
              <LockKeyhole />
              Zablokuj
            </Button>
            <Button variant="ghost" disabled={account.busy} onClick={account.logout}>
              Wyloguj
            </Button>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Zablokowanie lub wylogowanie szyfruje również oczekujące zmiany. Samo zamknięcie
            karty może pozostawić jawną bazę roboczą.
          </p>
        </>
      )}
    </section>
  );
}
