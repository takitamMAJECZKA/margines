"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { newRecoveryKey, type Credential } from "@/lib/crypto/recovery";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MIN_PASSPHRASE, MAX_PASSPHRASE } from "@/lib/crypto/envelope";

export function PassphraseForm({
  create,
  canEnroll = create,
  canRecover = !create,
  busy,
  onSubmit,
  submitLabel,
  children,
}: {
  create: boolean;
  canEnroll?: boolean;
  canRecover?: boolean;
  busy: boolean;
  onSubmit: (passphrase: Credential) => void;
  submitLabel: string;
  children?: ReactNode;
}) {
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);
  const [mismatch, setMismatch] = useState(false);
  const [recover, setRecover] = useState(false);
  const [code, setCode] = useState("");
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
        onSubmit(recover ? { recovery: phrase } : code ? { phrase, enroll: code } : phrase);
      }}
    >
      {create && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Użyj co najmniej 16 znaków. Wybierz kilka losowych słów lub użyj menedżera haseł.
          Zachowaj frazę w bezpiecznym miejscu. Możesz też utworzyć osobny klucz na wypadek jej
          utraty.
        </p>
      )}
      <label className="grid gap-1 text-sm font-medium" htmlFor={id}>
        {recover ? "Klucz odzyskiwania" : "Fraza szyfrująca"}
        <Input
          ref={first}
          id={id}
          type={visible ? "text" : "password"}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete={recover ? "off" : create ? "new-password" : "current-password"}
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
      {canRecover && !code && !create && (
        <button
          type="button"
          className="justify-self-start py-1 text-sm font-medium text-primary underline underline-offset-4"
          disabled={busy}
          onClick={() => {
            first.current!.value = "";
            setVisible(false);
            setRecover(!recover);
            first.current!.focus();
          }}
        >
          {recover ? "Użyj frazy szyfrującej" : "Użyj klucza odzyskiwania"}
        </button>
      )}
      {canEnroll && !recover && (
        <div className="grid gap-2 rounded-xl border p-3 text-sm">
          {code ? (
            <>
              <p>
                Przechowuj klucz osobno, np. w menedżerze haseł. Otwiera dane zamiast frazy.
                Nie wysyłaj go nikomu.
              </p>
              <label className="grid gap-1 font-medium">
                Nowy klucz odzyskiwania
                <textarea
                  className="w-full resize-none break-all rounded-lg border bg-background p-2 font-mono text-sm"
                  readOnly
                  autoComplete="off"
                  spellCheck={false}
                  rows={3}
                  value={code}
                  onFocus={(event) => event.target.select()}
                />
              </label>
              <label className="flex items-start gap-2">
                <input
                  className="mt-1 accent-primary"
                  required
                  type="checkbox"
                  disabled={busy}
                />
                Klucz jest zapisany w bezpiecznym miejscu
              </label>
            </>
          ) : (
            <p className="text-muted-foreground">
              Opcjonalny klucz pozwoli otworzyć dane po utracie frazy. Jego treść zobaczysz
              tylko teraz.
            </p>
          )}
          <button
            type="button"
            className="justify-self-start py-1 font-medium text-primary underline underline-offset-4"
            disabled={busy}
            onClick={() => setCode(code ? "" : newRecoveryKey())}
          >
            {code ? "Kontynuuj bez klucza" : "Utwórz klucz odzyskiwania"}
          </button>
        </div>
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
