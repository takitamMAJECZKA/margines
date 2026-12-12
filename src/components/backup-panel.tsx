"use client";

import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Download, FileCheck2, Upload } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";

import type { Credential } from "@/lib/crypto/recovery";
import { EncryptionError, hasRecoveryHeader } from "@/lib/crypto/envelope";
import { decryptBackup, encryptedBackup, inspectFile } from "@/db/encrypted-backup";
import { useCloud } from "@/components/auth/cloud-provider";
import { PassphraseForm } from "@/components/auth/passphrase-form";
import { db } from "@/db";
import { BackupError, makeBackup, restoreBackup, type Backup } from "@/db/backup";
import {
  persistSelectedDictionaryId,
  readSelectedDictionaryId,
} from "@/hooks/use-dictionary-selection";
import { readUserPreferences, replaceUserPreferences } from "@/lib/user-preferences";
import { wordCountLabel } from "@/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

export function BackupPanel() {
  const account = useCloud();
  const fileInput = useRef<HTMLInputElement>(null);
  const { setTheme } = useTheme();
  const [backup, setBackup] = useState<Backup | null>(null);
  const [prompt, setPrompt] = useState<"download" | File | null>(null);
  const [canRecover, setCanRecover] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const count = useLiveQuery(() => db.words.count(), []);

  async function perform(task: () => Promise<void>, fallback: string) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await task();
    } catch (cause) {
      setError(
        cause instanceof BackupError || cause instanceof EncryptionError
          ? cause.message
          : fallback,
      );
    } finally {
      setBusy(false);
    }
  }

  function download() {
    setError("");
    setPrompt("download");
  }

  function submit(passphrase: Credential) {
    if (prompt instanceof File) {
      void perform(async () => {
        setBackup(await decryptBackup(prompt, passphrase));
        setPrompt(null);
      }, "Nie udało się odszyfrować pliku.");
      return;
    }
    void perform(async () => {
      const data = await makeBackup(readUserPreferences(), readSelectedDictionaryId());
      const url = URL.createObjectURL(await encryptedBackup(data, passphrase));
      const link = document.createElement("a");
      link.href = url;
      link.download = `margines-${new Date(data.exportedAt).toISOString().slice(0, 19).replaceAll(":", "-")}.margines`;
      document.body.append(link);
      link.click();
      link.remove();
      setPrompt(null);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }, "Nie udało się przygotować kopii.");
  }

  function restore() {
    if (!backup) return;
    void perform(async () => {
      const restored = await restoreBackup(backup);
      replaceUserPreferences(restored.preferences);
      persistSelectedDictionaryId(
        restored.selectedDictionaryId ?? restored.dictionaries[0].id,
      );
      setTheme(restored.preferences.theme);
      setBackup(null);
      toast.success(`Przywrócono ${wordCountLabel(restored.words.length)} i postęp nauki.`);
    }, "Przywracanie nie powiodło się. Sprawdź ilość wolnego miejsca w przeglądarce.");
  }

  return (
    <section
      className="rounded-2xl border bg-card p-4 shadow-card sm:p-5"
      aria-labelledby="backup-heading"
    >
      <h2 className="font-display text-lg font-medium" id="backup-heading">
        Kopia zapasowa
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
        Słowniki, zestawy, historia nauki i ustawienia są na tym urządzeniu. Pobierz kopię
        przed zmianą telefonu lub wyczyszczeniem przeglądarki.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" disabled={busy} onClick={download}>
          <Download /> Pobierz kopię
        </Button>
        <Button
          type="button"
          disabled={busy}
          variant="outline"
          onClick={() => fileInput.current?.click()}
        >
          <Upload /> Przywróć z pliku
        </Button>
        <input
          ref={fileInput}
          hidden
          aria-label="Plik kopii"
          type="file"
          accept=".margines,.json,application/json,application/octet-stream"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file)
              void perform(async () => {
                const parsed = await inspectFile(file);
                setLegacy(!!parsed);
                if (parsed) setBackup(parsed);
                else {
                  setCanRecover(
                    hasRecoveryHeader(new Uint8Array(await file.slice(0, 5).arrayBuffer())),
                  );
                  setPrompt(file);
                }
              }, "Nie udało się odczytać pliku.");
          }}
        />
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        Szyfrowany plik .margines do 32 MB. Możesz również odtworzyć starszą kopię JSON.
      </p>
      {error && !backup && !prompt && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <AlertDialog
        open={!!backup || !!prompt}
        onOpenChange={(open) => {
          if (!open && !busy) {
            if (prompt) setPrompt(null);
            else setBackup(null);
            setError("");
          }
        }}
      >
        {prompt && (
          <AlertDialogContent className="max-h-[94dvh] overflow-y-auto">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {prompt === "download" ? "Zaszyfruj kopię" : "Otwórz kopię"}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {prompt === "download"
                  ? "Wybierz osobną frazę dla tego pliku. Zaszyfrujemy go na tym urządzeniu."
                  : "Podaj frazę użytą przy zapisywaniu tego pliku."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <PassphraseForm
              create={prompt === "download"}
              canRecover={prompt !== "download" && canRecover}
              busy={busy}
              onSubmit={submit}
              submitLabel={prompt === "download" ? "Zaszyfruj i pobierz" : "Odszyfruj"}
            >
              <AlertDialogCancel type="button" disabled={busy}>
                Anuluj
              </AlertDialogCancel>
            </PassphraseForm>
          </AlertDialogContent>
        )}
        {backup && !prompt && (
          <AlertDialogContent className="max-h-[94dvh] overflow-y-auto">
            <AlertDialogHeader>
              <FileCheck2 className="mb-1 size-6 text-primary" aria-hidden="true" />
              <AlertDialogTitle>Przywrócić kopię?</AlertDialogTitle>
              <AlertDialogDescription>
                {legacy && "Starszy plik JSON bez szyfrowania. "}
                Zapisano{" "}
                {new Date(backup.exportedAt).toLocaleString("pl-PL", {
                  dateStyle: "long",
                  timeStyle: "short",
                })}
                .
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="rounded-xl border bg-card p-4 text-sm">
              <p className="break-words font-medium">
                {backup.dictionaries.map((item) => item.name).join(" · ")}
              </p>
              <p className="mt-2 text-muted-foreground">
                {wordCountLabel(backup.words.length)} · zestawy {backup.sets.length} ·
                odpowiedzi {backup.reviews.length}
              </p>
            </div>
            <p className="text-sm leading-relaxed">
              <strong>
                Ta operacja zastąpi wszystkie obecne słowniki
                {count != null ? ` (${wordCountLabel(count)})` : ""}, zestawy, historię i
                ustawienia.
              </strong>{" "}
              {account &&
                "Po synchronizacji zastąpione dane trafią też na pozostałe urządzenia. "}
              Nie można jej cofnąć. Zamknij pozostałe karty Marginesu i zachowaj własną kopię.
            </p>
            <Button type="button" variant="outline" disabled={busy} onClick={download}>
              <Download /> Pobierz obecne dane
            </Button>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Anuluj</AlertDialogCancel>
              <AlertDialogAction
                disabled={busy}
                onClick={(event) => {
                  event.preventDefault();
                  restore();
                }}
              >
                {busy ? "Proszę czekać…" : "Zastąp dane"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </section>
  );
}
