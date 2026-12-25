"use client";

import { useId, useState } from "react";
import { ArrowRight, BookOpen, Languages } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Dictionary } from "@/db/types";
import { LANGUAGES, type LanguageCode } from "@/lib/languages";
import { readUserPreferences } from "@/lib/user-preferences";
import { wordTextSchema } from "@/lib/validation";

export function QuickLookup({
  dictionary,
  word,
  onWordChange,
  onLookup,
  onManual,
}: {
  dictionary: Dictionary;
  word: string;
  onWordChange: (word: string) => void;
  onLookup: (word: string, language: LanguageCode) => void;
  onManual: () => void;
}) {
  const id = useId();
  const [language, setLanguage] = useState<LanguageCode>(() =>
    dictionary.isNative || readUserPreferences().defaultWordInputLanguage === "polish"
      ? "pl"
      : dictionary.sourceLanguage,
  );
  const [error, setError] = useState("");
  const output = language === "pl" ? dictionary.sourceLanguage : "pl";
  const title = dictionary.isNative ? "Sprawdź znaczenie" : "Przetłumacz słowo";

  return (
    <section aria-labelledby={`${id}-heading`} className="relative min-w-0 rounded-lg border bg-card px-5 py-5 sm:px-7 sm:py-6">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
          {dictionary.isNative ? <BookOpen size={18} aria-hidden="true" /> : <Languages size={18} aria-hidden="true" />}
        </span>
        <h2 id={`${id}-heading`} className="font-display text-2xl tracking-tight">{title}</h2>
      </div>
      <form className="mt-4" onSubmit={(event) => {
        event.preventDefault();
        const parsed = wordTextSchema.safeParse(word);
        if (!parsed.success) {
          setError(parsed.error.issues[0]?.message ?? "Wpisz słowo lub wyrażenie.");
          return;
        }
        onLookup(parsed.data, language);
      }}>
        <div className="mb-2 flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {dictionary.isNative ? "Definicje z Wikisłownika" : (
            <>
              <select aria-label="Język wpisywania" value={language}
                onChange={(event) => setLanguage(event.target.value as LanguageCode)}
                className="min-h-8 rounded border border-input bg-background px-2 text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                <option value={dictionary.sourceLanguage}>{LANGUAGES[dictionary.sourceLanguage].name}</option>
                <option value="pl">Polski</option>
              </select>
              <ArrowRight size={13} aria-hidden="true" />
              <span>{LANGUAGES[output].name}</span>
            </>
          )}
        </div>
        <div className="flex gap-2">
          <Input aria-label="Słowo lub wyrażenie" lang={language} value={word}
            onChange={(event) => { onWordChange(event.target.value); setError(""); }}
            placeholder="Wpisz słowo lub wyrażenie" autoComplete="off" autoCapitalize="none"
            spellCheck={false} enterKeyHint="search" maxLength={80}
            aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined}
            className="h-11 min-w-0 bg-background text-base" />
          <Button type="submit" className="h-11 shrink-0 px-3 sm:px-4">Sprawdź <ArrowRight aria-hidden="true" /></Button>
        </div>
        {error && <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      </form>
      <button type="button" onClick={onManual} className="mt-2 min-h-8 text-xs font-medium text-primary underline decoration-primary/35 underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring">
        Dodaj słowo ręcznie
      </button>
    </section>
  );
}
