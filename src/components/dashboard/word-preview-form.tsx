"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Loader2,
  Save,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DuplicateWordError, ValidationError } from "@/db/errors";
import { createWord } from "@/db/words";
import type { Dictionary, Passage, Word, WordSet } from "@/db/types";
import { useSpeech } from "@/hooks/use-speech";
import { PassageFields } from "./passage-fields";
import { LANGUAGES } from "@/lib/languages";
import { cn } from "@/lib/utils";
import { firstZodError, wordDraftSchema } from "@/lib/validation";
import type {
  AuthenticExample,
  EnrichResponse,
  TranslationProviderName,
} from "@/types/api";

type ExampleSelection = string | null;

function providerLabel(provider: TranslationProviderName | null): string {
  if (provider === "deepl") return "DeepL";
  if (provider === "libretranslate") return "LibreTranslate";
  if (provider === "wiktionary") return "Wikisłownik";
  return "API";
}

function ExampleCard({
  active,
  sentence,
  translation,
  source,
  onSelect,
}: {
  active: boolean;
  sentence: string;
  translation: string;
  source: "Tatoeba" | "AI";
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      className={cn(
        "w-full rounded-xl border p-3.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
        active
          ? "border-primary/40 bg-primary/[0.055]"
          : "border-border bg-card/50 hover:border-primary/20 hover:bg-card",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">
          {source === "AI" ? "Przykład AI" : "Przykład"}
        </span>
        <span
          className={cn(
            "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border",
            active
              ? "border-primary bg-primary text-primary-foreground"
              : "border-input text-transparent",
          )}
        >
          <Check className="size-3" aria-hidden="true" />
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-foreground">{sentence}</p>
      {translation ? (
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {translation}
        </p>
      ) : null}
    </button>
  );
}

interface WordPreviewFormProps {
  dictionary: Dictionary;
  enrichment: EnrichResponse;
  manual?: boolean;
  setIds?: string[];
  sets?: WordSet[];
  retrying: boolean;
  examplesLoading: boolean;
  onRetry: () => void;
  onRetryExamples: () => void;
  onBack: () => void;
  onClose: () => void;
  onSaved: (word: Word) => void;
  onChangeInputLanguage: () => void;
}

export function WordPreviewForm({
  dictionary,
  enrichment,
  manual = false,
  setIds = [],
  sets = [],
  retrying,
  examplesLoading,
  onRetry,
  onRetryExamples,
  onBack,
  onClose,
  onSaved,
  onChangeInputLanguage,
}: WordPreviewFormProps) {
  const examples = enrichment.examples.slice(0, 1);
  const firstExample = examples[0];
  const speech = useSpeech();
  const [originalWord, setOriginalWord] = useState(enrichment.word);
  const [translation, setTranslation] = useState(enrichment.translation.text ?? "");
  const [selectedId, setSelectedId] = useState<ExampleSelection>(
    firstExample?.id ?? null,
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [manualTranslation, setManualTranslation] = useState(false);
  const [selectedSetIds, setSelectedSetIds] = useState(setIds);
  const [passages, setPassages] = useState<Passage[]>([]);

  // Examples arrive after the translation preview opens. Falling back to the
  // first one keeps the selection valid without an extra render cycle.
  const selectedExample: AuthenticExample | undefined =
    examples.find((example) => example.id === selectedId) ?? examples[0];

  // An example without a translation is not useful on a flashcard. Save the
  // word without it and let the background lookup find a translated one.
  const usableExample =
    selectedExample && selectedExample.translation.trim()
      ? selectedExample
      : undefined;
  const needsExampleSearch = !manual && !dictionary.isNative && !usableExample;

  function selectExample(example: AuthenticExample) {
    setSelectedId(example.id);
    setFormError(null);
  }

  function toggleSet(setId: string) {
    setSelectedSetIds((current) =>
      current.includes(setId)
        ? current.filter((id) => id !== setId)
        : [...current, setId],
    );
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const selectedSource = usableExample?.source;

    const draft = {
      passages,
      originalWord,
      translation,
      exampleSentence: usableExample?.text ?? "",
      exampleTranslation: usableExample?.translation ?? "",
      exampleAnswer: usableExample?.answer ?? "",
      exampleType: usableExample
        ? selectedSource === "AI"
          ? ("ai" as const)
          : ("authentic" as const)
        : ("manual" as const),
      exampleSource: selectedSource ?? "",
      exampleSourceUrl: usableExample?.sourceUrl ?? "",
      exampleAttribution: usableExample?.attribution ?? "",
    };

    const parsed = wordDraftSchema.safeParse(draft);
    if (!parsed.success) {
      setFormError(firstZodError(parsed.error));
      return;
    }

    setSaving(true);
    setFormError(null);

    try {
      const savedWord = await createWord(dictionary.id, parsed.data, selectedSetIds);
      onSaved(savedWord);
      toast.success(`Dodano „${savedWord.originalWord}” do słownika`);
      onClose();
    } catch (error) {
      if (error instanceof DuplicateWordError || error instanceof ValidationError) {
        setFormError(error.message);
      } else {
        console.error(error);
        setFormError("Nie udało się zapisać słowa.");
      }
    } finally {
      setSaving(false);
    }
  }

  const targetLanguage = LANGUAGES[dictionary.targetLanguage].name;
  const translationError = enrichment.translation.error;
  const examplesError = enrichment.examplesError;
  const failedProvider = enrichment.translation.provider
    ? providerLabel(enrichment.translation.provider)
    : null;
  const showCancelPrompt =
    Boolean(translationError) && !manualTranslation && !translation.trim();

  return (
    <>
      <DialogHeader>
        {!manual && <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="-ml-2 w-fit text-muted-foreground"
        >
          <ArrowLeft />
          Zmień słowo
        </Button>}
        {!manual && !dictionary.isNative ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onChangeInputLanguage}
            className="-ml-2 w-fit text-muted-foreground"
          >
            Zmień język wpisywania
          </Button>
        ) : null}
        <DialogTitle>{manual ? "Dodaj słowo ręcznie" : "Sprawdź i zapisz"}</DialogTitle>
        <DialogDescription>
          {manual
            ? "Wpisz słowo i jego znaczenie. Możesz też dodać fragment lektury."
            : "Sprawdź znaczenie i zapisz słowo. Jeśli znajdziemy przykład, dołączymy go do fiszki."}
        </DialogDescription>
      </DialogHeader>

      {!manual && <div className="rounded-xl border border-border/80 bg-muted/45 px-4 py-3.5">
        <p className="text-[10px] font-medium tracking-[0.16em] text-muted-foreground uppercase">
          Nowe słowo
        </p>
        <div className="mt-1 flex items-start justify-between gap-2">
          <p lang={dictionary.sourceLanguage} className="min-w-0 wrap-break-word font-display text-3xl leading-tight font-medium tracking-[-0.025em]">
            {enrichment.word}
          </p>
          <Button type="button" variant="ghost" size="icon-sm"
            aria-label={speech.speakingKey ? "Zatrzymaj wymowę" : "Posłuchaj wymowy"}
            title={speech.speakingKey ? "Zatrzymaj wymowę" : "Posłuchaj wymowy"}
            onClick={() => speech.speakingKey ? speech.stop() : speech.speak(enrichment.word, dictionary.sourceLanguage)}>
            {speech.speakingKey ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
          </Button>
        </div>
        {enrichment.articleApplied ? (
          <p className="mt-1 text-xs text-muted-foreground">Dodano rodzajnik „{enrichment.word.split(" ")[0]}” z Wikisłownika.</p>
        ) : null}
      </div>}

      <form onSubmit={handleSave} className="grid gap-6">
        {manual && (
          <div className="grid gap-2">
            <Label htmlFor="manual-word">Słowo lub wyrażenie</Label>
            <Input id="manual-word" lang={dictionary.sourceLanguage} value={originalWord}
              onChange={(event) => { setOriginalWord(event.target.value); setFormError(null); }}
              maxLength={80} required autoFocus />
          </div>
        )}
        <div className="grid gap-2">
          <Label htmlFor="word-translation">
            {dictionary.isNative ? "Definicja po polsku" : `Tłumaczenie na ${targetLanguage}`}{" "}
            <span className="text-destructive" aria-hidden="true">
              *
            </span>
          </Label>
          <Textarea
            id="word-translation"
            value={translation}
            onChange={(event) => {
              setTranslation(event.target.value);
              setFormError(null);
            }}
            rows={2}
            placeholder={
              dictionary.isNative
                ? "Popraw definicję lub wpisz ją ręcznie"
                : "Wpisz polskie tłumaczenie"
            }
            className="min-h-16"
          />
          {translation && !translationError && !manual ? (
            <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Sparkles className="size-3 text-emerald-600 dark:text-emerald-400" />
                  {enrichment.reverseLookup
                    ? "Polskie znaczenie wpisane przez Ciebie"
                    : dictionary.isNative
                ? enrichment.translation.provider === "wiktionary" ? "Definicje z polskiego Wikisłownika" : "Definicja wpisana ręcznie"
                : `Tłumaczenie automatyczne · ${providerLabel(enrichment.translation.provider)}`}
            </p>
          ) : null}
          {translationError ? (
            <div
              role="alert"
              className="mt-1 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2.5 text-xs leading-relaxed text-amber-900 dark:text-amber-200"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-medium">
                    {failedProvider
                      ? `${failedProvider} nie zwrócił tłumaczenia.`
                      : "Nie udało się pobrać tłumaczenia."}
                  </p>
                  <p>{translationError.message}</p>
                  {showCancelPrompt ? (
                    <p>
                      Czy chcesz anulować dodanie tego słowa, czy wpisać
                      tłumaczenie ręcznie?
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="mt-2.5 ml-5 flex flex-wrap items-center gap-2">
                {showCancelPrompt ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setManualTranslation(true)}
                    >
                      Wpiszę ręcznie
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={onClose}
                    >
                      Anuluj dodawanie
                    </Button>
                  </>
                ) : null}
                {!retrying ? (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="underline decoration-amber-700/30 underline-offset-2 hover:no-underline dark:decoration-amber-300/30"
                  >
                    Spróbuj ponownie
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {!dictionary.isNative && <section className="grid gap-2.5" aria-labelledby="examples-heading">
          <Label id="examples-heading">Przykład zdania</Label>

          {examples.length > 0 ? (
            <>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {examples[0]?.source === "AI"
                  ? "Tatoeba nie miała zdania z tym słowem, więc przygotowaliśmy krótkie zdanie AI wraz z tłumaczeniem."
                  : "Zdanie z tłumaczeniem zostanie dołączone do fiszki."}
              </p>
              <div className="grid gap-2">
                {examples.map((example) => (
                  <ExampleCard
                    key={example.id}
                    active={selectedExample?.id === example.id}
                    sentence={example.text}
                    translation={example.translation}
                    source={example.source}
                    onSelect={() => selectExample(example)}
                  />
                ))}
              </div>
              {examplesLoading ? (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  Szukam kolejnych przykładów…
                </p>
              ) : needsExampleSearch ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  To zdanie nie ma jeszcze tłumaczenia. Możesz zapisać słowo
                  teraz — zdanie z tłumaczeniem dołączymy automatycznie, gdy je
                  znajdziemy.{" "}
                  {!retrying ? (
                    <button
                      type="button"
                      onClick={onRetryExamples}
                      className="underline decoration-border underline-offset-2 hover:text-foreground"
                    >
                      Spróbuj ponownie
                    </button>
                  ) : null}
                </p>
              ) : null}
            </>
          ) : examplesLoading ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-3.5 py-3 text-xs leading-relaxed text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin text-primary" />
              <span>Szukam zdania w Tatoeba. Jeśli go nie znajdę, wygeneruje je AI.</span>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-border bg-muted/30 px-3.5 py-3 text-xs leading-relaxed text-muted-foreground">
              {examplesError ? `${examplesError.message} ` : ""}
              Możesz zapisać słowo bez przykładu — poszukamy go w tle i
              dołączymy automatycznie.
              {!retrying ? (
                <button
                  type="button"
                  onClick={onRetryExamples}
                  className="ml-1 underline decoration-border underline-offset-2 hover:text-foreground"
                >
                  Spróbuj ponownie
                </button>
              ) : null}
            </div>
          )}
        </section>}

        <PassageFields dictionaryId={dictionary.id} value={passages} onChange={setPassages} />
        <fieldset className="grid gap-2.5 rounded-xl border border-border/80 bg-card/40 p-3.5">
          <legend className="px-1 text-sm font-medium">Zestawy</legend>
          {sets.length > 0 ? (
            <>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Zaznacz zestawy, w których ma pojawić się to słowo.
              </p>
              <div className="grid gap-0.5">
                {sets.map((set) => (
                  <label
                    key={set.id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-2 transition-colors hover:bg-muted/60"
                  >
                    <input
                      type="checkbox"
                      checked={selectedSetIds.includes(set.id)}
                      onChange={() => toggleSet(set.id)}
                      className="size-4 shrink-0 accent-primary"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {set.name}
                    </span>
                  </label>
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">
              Nie masz jeszcze zestawów. Utwórz je na stronie głównej, aby
              grupować słowa.
            </p>
          )}
        </fieldset>

        {formError ? (
          <p
            role="alert"
            className="rounded-xl border border-destructive/20 bg-destructive/[0.06] px-3.5 py-3 text-sm text-destructive"
          >
            {formError}
          </p>
        ) : null}

        {retrying ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            Ponawiam wyszukiwanie…
          </p>
        ) : null}

        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Anuluj
            </Button>
          </DialogClose>
          <Button type="submit" disabled={saving || retrying}>
            {saving ? <Loader2 className="animate-spin" /> : <Save />}
            Zapisz słowo
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
