"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MIN_PASSPHRASE, MAX_PASSPHRASE } from "@/lib/crypto/envelope";

export function PassphraseForm({
  create,
  busy,
  onSubmit,
  submitLabel,
  children,
}: {
  create: boolean;
  busy: boolean;
  onSubmit: (passphrase: string) => void;
  submitLabel: string;
  children?: ReactNode;
}) {
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  const [mismatch, setMismatch] = useState(false);
  const [visible, setVisible] = useState(false);
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        const phrase = first.current!.value;
        if (create && phrase !== second.current?.value) {
          setMismatch(true);
          second.current?.focus();
          return;
        }
        setMismatch(false);
        setVisible(false);
        event.currentTarget.reset();
        onSubmit(phrase);
      }}
    >
      {create && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Użyj co najmniej 16 znaków. Wybierz kilka losowych słów lub użyj menedżera haseł.
          Zachowaj frazę w bezpiecznym miejscu. Nie możemy jej odzyskać.
        </p>
      )}
      <label className="grid gap-1 text-sm font-medium" htmlFor={id}>
        Fraza szyfrująca
        <Input
          ref={first}
          id={id}
          type={visible ? "text" : "password"}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete={create ? "new-password" : "current-password"}
          required
          minLength={MIN_PASSPHRASE}
          maxLength={MAX_PASSPHRASE}
          disabled={busy}
        />
      </label>
      {create && (
        <div className="flex flex-wrap gap-3 text-xs font-medium text-primary">
          <button
            type="button"
            className="py-1 underline underline-offset-4"
            disabled={busy}
            onClick={() => {
              const random = crypto.getRandomValues(new Uint8Array(32));
              first.current!.value = btoa(String.fromCharCode(...random))
                .replaceAll("+", "-")
                .replaceAll("/", "_")
                .replace(/=+$/, "");
              random.fill(0);
              second.current!.value = "";
              setVisible(true);
              first.current!.select();
              setMismatch(false);
            }}
          >
            Wygeneruj i pokaż losową frazę
          </button>
          <button
            type="button"
            className="py-1 underline underline-offset-4"
            disabled={busy}
            onClick={() => setVisible(!visible)}
          >
            {visible ? "Ukryj frazę" : "Pokaż frazę"}
          </button>
        </div>
      )}
      {create && (
        <label className="grid gap-1 text-sm font-medium">
          Powtórz frazę
          <Input
            ref={second}
            type="password"
            autoComplete="new-password"
            required
            maxLength={MAX_PASSPHRASE}
            disabled={busy}
            aria-invalid={mismatch}
          />
        </label>
      )}
      {mismatch && (
        <p role="alert" className="text-sm text-destructive">
          Frazy muszą być jednakowe.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {children}
        <Button type="submit" disabled={busy}>
          <KeyRound />
          {busy ? "Proszę czekać…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
