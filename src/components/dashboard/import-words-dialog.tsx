"use client";

import { useState } from "react";
import { FileUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select-native";
import { Textarea } from "@/components/ui/textarea";
import { ValidationError } from "@/db/errors";
import type { Dictionary, Word, WordSet } from "@/db/types";
import { importVocabulary } from "@/db/vocabulary-import";
import { wordCountLabel } from "@/lib/utils";
import {
  MAX_IMPORT_BYTES,
  previewVocabulary,
  type Preview,
  type Separator,
} from "@/lib/vocabulary-import";

export function ImportWordsDialog({
  dictionary,
  sets,
  words,
  onClose,
  onImported,
}: {
  dictionary: Dictionary;
  sets: WordSet[];
  words: Word[];
  onClose: () => void;
  onImported: () => void;
}) {
  const [text, setText] = useState("");
  const [separator, setSeparator] = useState<Separator>("auto");
  const [skipHeader, setSkipHeader] = useState(false);
  const [setId, setSetId] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load(file: File) {
    setError("");
    setBusy(true);
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error();
      const contents = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer(),
      );
      setText(contents);
      if (file.name.toLowerCase().endsWith(".tsv")) setSeparator("\t");
      else setSeparator("auto");
    } catch {
      setError("Nie można wczytać pliku. Wybierz plik UTF-8 o rozmiarze do 1 MB.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview?.rows.length || preview.errors.length || busy) return;
    setBusy(true);
    try {
      const added = await importVocabulary(dictionary.id, preview.rows, setId);
      const skipped = preview.duplicates + preview.rows.length - added;
      toast.success(
        `Dodano ${wordCountLabel(added)}.${skipped ? ` Pominięte duplikaty · ${skipped}` : ""}`,
      );
      onImported();
      onClose();
    } catch (cause) {
      setError(
        cause instanceof ValidationError
          ? cause.message
          : "Import nie powiódł się. Nie zapisano żadnych zmian.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{preview ? "Podgląd importu" : "Importuj słowa"}</DialogTitle>
          <DialogDescription>
            {dictionary.name}
            {setId
              ? ` · ${sets.find((item) => item.id === setId)?.name ?? "Brak zestawu"}`
              : ""}
            {" · "}Istniejące słowa i ich oceny pozostaną bez zmian.
          </DialogDescription>
        </DialogHeader>
        {!preview ? (
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              setError("");
              setPreview(
                previewVocabulary(
                  text,
                  separator,
                  skipHeader,
                  words.map((word) => word.normalizedWord),
                ),
              );
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="vocabulary-file">Plik CSV lub TSV · UTF-8, do 1 MB</Label>
              <input
                id="vocabulary-file"
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                className="min-w-0 w-full text-sm file:mr-3 file:cursor-pointer file:rounded-xl file:border file:bg-card file:px-3 file:py-2.5"
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void load(file);
                }}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vocabulary-list">Lub wklej listę</Label>
              <Textarea
                id="vocabulary-list"
                rows={5}
                value={text}
                disabled={busy}
                onChange={(event) => {
                  setText(event.target.value);
                  setError("");
                }}
                placeholder={dictionary.isNative ? "brzask;świt" : "dog;pies\ncat;kot"}
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                Jeden wiersz na słowo, maksymalnie 500. Dwie pierwsze kolumny to słowo i
                znaczenie. Dalej możesz dodać przykład i jego tłumaczenie. Import działa
                lokalnie.
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vocabulary-delimiter">Separator kolumn</Label>
              <NativeSelect
                id="vocabulary-delimiter"
                value={separator}
                onChange={(event) => setSeparator(event.target.value as Separator)}
              >
                <option value="auto">Wykryj automatycznie</option>
                <option value=";">Średnik</option>
                <option value=",">Przecinek</option>
                <option value={"\t"}>Tabulator</option>
              </NativeSelect>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={skipHeader}
                onChange={(event) => setSkipHeader(event.target.checked)}
              />
              Pomiń wiersz nagłówka
            </label>
            {!!sets.length && (
              <div className="grid gap-2">
                <Label htmlFor="import-set">Zestaw dla nowych słów</Label>
                <NativeSelect
                  id="import-set"
                  value={setId}
                  onChange={(event) => setSetId(event.target.value)}
                >
                  <option value="">Bez zestawu</option>
                  {sets.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline" disabled={busy}>
                  Anuluj
                </Button>
              </DialogClose>
              <Button type="submit" disabled={busy || !text.trim() || !!error}>
                Sprawdź listę
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <p className="text-sm font-medium">
              Nowe słowa · {preview.rows.length}　Duplikaty · {preview.duplicates}　Błędy ·{" "}
              {preview.errors.length}
            </p>
            {preview.errors.length > 0 && (
              <div
                role="alert"
                className="max-h-36 overflow-y-auto rounded-xl border border-destructive/30 p-3 text-sm text-destructive"
              >
                <p className="mb-1 font-medium">Popraw błędy przed zapisem.</p>
                {preview.errors.map((message) => (
                  <p key={message}>{message}</p>
                ))}
              </div>
            )}
            {preview.rows.length > 0 && (
              <ol className="max-h-[36dvh] divide-y overflow-y-auto border-y">
                {preview.rows.map(({ line, draft }) => (
                  <li key={line} className="break-words py-2 text-sm">
                    <span className="mr-2 text-xs text-muted-foreground">{line}.</span>
                    <strong>{draft.originalWord}</strong> — {draft.translation}
                    {draft.exampleSentence && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {draft.exampleSentence} {draft.exampleTranslation}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setError("");
                }}
              >
                Wróć do listy
              </Button>
              <Button
                onClick={confirm}
                disabled={busy || !!preview.errors.length || !preview.rows.length}
              >
                <FileUp /> {busy ? "Importuję…" : "Zapisz nowe słowa"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
