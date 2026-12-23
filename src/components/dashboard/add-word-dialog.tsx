"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertCircle, Loader2, Search } from "lucide-react";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getCachedLookup, lookupKey, saveLookup } from "@/db/lookups";
import type { Dictionary, WordSet } from "@/db/types";
import { attachExampleIfEmpty, findWordByText } from "@/db/words";
import { ApiClientError, fetchArticle, fetchDefinition, fetchEnrichment, fetchExamples } from "@/lib/api-client";
import { LANGUAGES, type ForeignLanguageCode, type LanguageCode } from "@/lib/languages";
import { readUserPreferences } from "@/lib/user-preferences";
import { normalizeWord } from "@/lib/utils";
import { wordTextSchema } from "@/lib/validation";
import type { EnrichResponse } from "@/types/api";

import { WordPreviewForm } from "./word-preview-form";

function manualEnrichment(word: string): EnrichResponse {
  return {
    word,
    translation: { text: null, provider: null, error: null },
    examples: [],
    examplesError: null,
    aiAvailable: false,
    fetchedAt: Date.now(),
  };
}

function failedEnrichment(word: string, message: string): EnrichResponse {
  return {
    word,
    translation: {
      text: null,
      provider: null,
      error: { code: "UNAVAILABLE", message },
    },
    examples: [],
    examplesError: null,
    aiAvailable: false,
    fetchedAt: Date.now(),
  };
}

interface AddWordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dictionary: Dictionary;
  /** Prefills the word field, e.g. from a search with no results. */
  initialWord?: string;
  initialLanguage?: LanguageCode;
  manual?: boolean;
  /** Sets the new word is automatically added to. */
  setIds?: string[];
  /** Groups that can be selected while adding the word. */
  sets?: WordSet[];
  onAdded?: () => void;
}

export function AddWordDialog({
  open,
  onOpenChange,
  dictionary,
  initialWord = "",
  initialLanguage,
  manual = false,
  setIds = [],
  sets = [],
  onAdded,
}: AddWordDialogProps) {
  const [phase, setPhase] = useState<"input" | "preview">(manual ? "preview" : "input");
  const [word, setWord] = useState(initialWord);
  const [inputLanguage, setInputLanguage] = useState<LanguageCode>(
    initialLanguage ?? (dictionary.isNative ||
      readUserPreferences().defaultWordInputLanguage === "polish"
      ? "pl"
      : dictionary.sourceLanguage),
  );
  const [directionDialogOpen, setDirectionDialogOpen] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const [enrichment, setEnrichment] = useState<EnrichResponse | null>(() =>
    manual ? manualEnrichment(initialWord) : null,
  );
  const [examplesLoading, setExamplesLoading] = useState(false);
  const [lookupPending, setLookupPending] = useState(false);

  const enrichmentRef = useRef(enrichment);
  const examplesAbortRef = useRef<AbortController | null>(null);
  const examplesRequestRef = useRef(0);
  const savedWordIdRef = useRef<string | null>(null);
  const autoStartedRef = useRef(false);
  const lookupInFlightRef = useRef(false);
  const closedRef = useRef(false);

  const sourceLanguage: ForeignLanguageCode | null = dictionary.isNative
    ? null
    : (dictionary.sourceLanguage as ForeignLanguageCode);

  function setCurrentEnrichment(next: EnrichResponse | null) {
    enrichmentRef.current = next;
    setEnrichment(next);
  }

  function cancelExamples() {
    examplesRequestRef.current += 1;
    examplesAbortRef.current?.abort();
    examplesAbortRef.current = null;
    setExamplesLoading(false);
  }

  async function loadExamples(text: string, key: string) {
    if (!sourceLanguage) return;

    cancelExamples();
    const requestId = examplesRequestRef.current;
    const controller = new AbortController();
    examplesAbortRef.current = controller;
    setExamplesLoading(true);

    try {
      const result = await fetchExamples(text, sourceLanguage, controller.signal);
      if (examplesRequestRef.current !== requestId) return;

      const current = enrichmentRef.current;
      if (!current || (current.baseWord ?? current.word) !== text) return;

      const merged: EnrichResponse = {
        ...current,
        examples: result.examples,
        examplesError: result.examplesError,
      };
      setCurrentEnrichment(merged);

      const savedWordId = savedWordIdRef.current;
      const firstExample = result.examples.find(
        (example) => example.text.trim() && example.translation.trim(),
      );
      if (savedWordId && firstExample) {
        await attachExampleIfEmpty(savedWordId, firstExample);
      }

      if (merged.examples.length > 0) {
        try {
          await saveLookup(key, dictionary.id, merged);
        } catch (error) {
          console.error(error);
        }
      }
    } catch (error) {
      if (examplesRequestRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      const current = enrichmentRef.current;
      if (!current || (current.baseWord ?? current.word) !== text) return;

      setCurrentEnrichment({
        ...current,
        examples: [],
        examplesError: {
          code:
            error instanceof ApiClientError && error.code === "TIMEOUT"
              ? "TIMEOUT"
              : "UNAVAILABLE",
          message:
            error instanceof ApiClientError
              ? error.message
              : "Nie udało się pobrać przykładów. Spróbuj ponownie.",
        },
      });
    } finally {
      if (examplesRequestRef.current === requestId) {
        examplesAbortRef.current = null;
        setExamplesLoading(false);
      }
    }
  }

  const lookupMutation = useMutation({
    mutationFn: async ({ text, force }: { text: string; force: boolean }) => {
      if (!sourceLanguage) {
        throw new ApiClientError("Ten słownik nie obsługuje automatycznego wyszukiwania.");
      }

      const targetLanguage = inputLanguage === "pl" ? sourceLanguage : "pl";
      const key = lookupKey(
        inputLanguage,
        targetLanguage,
        normalizeWord(text),
      );

      if (!force) {
        const cached = await getCachedLookup(key);
        if (cached) {
          const response =
            sourceLanguage === "en" && cached.articleApplied && cached.baseWord
              ? {
                  ...cached,
                  word: cached.baseWord,
                  articleApplied: false,
                }
              : cached;
          return { response, key };
        }
      }

      if (inputLanguage === "pl") {
        const translated = await fetchEnrichment(text, "pl", sourceLanguage);
        if (!translated.translation.text) {
          throw new ApiClientError(
            translated.translation.error?.message ?? "Nie udało się przetłumaczyć słowa.",
            translated.translation.error?.code,
          );
        }

        const baseWord = translated.translation.text.trim();
        const article = await fetchArticle(baseWord, sourceLanguage).catch(() => null);
        const response: EnrichResponse = {
          ...translated,
          word: article?.applied ? article.word : baseWord,
          baseWord,
          articleApplied: Boolean(article?.applied),
          reverseLookup: true,
          translation: { text, provider: null, error: null },
          examples: [],
        };
        return { response, key };
      }

      const [translated, article] = await Promise.all([
        fetchEnrichment(text, sourceLanguage),
        fetchArticle(text, sourceLanguage).catch(() => null),
      ]);
      const response: EnrichResponse = article?.applied
        ? { ...translated, word: article.word, baseWord: text, articleApplied: true }
        : translated;
      return { response, key };
    },
  });

  async function runLookup(force: boolean) {
    if (lookupInFlightRef.current) return;
    lookupInFlightRef.current = true;
    setLookupPending(true);
    try {
      await performLookup(force);
    } finally {
      lookupInFlightRef.current = false;
      if (!closedRef.current) setLookupPending(false);
    }
  }

  async function performLookup(force: boolean) {
    const parsedWord = wordTextSchema.safeParse(word);
    if (!parsedWord.success) {
      setInputError(parsedWord.error.issues[0]?.message ?? "Wpisz poprawne słowo.");
      return;
    }

    const text = parsedWord.data;
    setInputError(null);

    try {
      const duplicate = await findWordByText(dictionary.id, text);
      if (closedRef.current) return;
      if (duplicate) {
        setInputError(
          `Słowo „${duplicate.originalWord}” już istnieje w tym słowniku.`,
        );
        return;
      }
    } catch (error) {
      if (closedRef.current) return;
      console.error(error);
      setInputError("Nie udało się sprawdzić duplikatów. Spróbuj ponownie.");
      return;
    }

    cancelExamples();

    if (!sourceLanguage) {
      try {
        const result = await fetchDefinition(text);
        if (closedRef.current) return;
        setCurrentEnrichment({
          ...manualEnrichment(text),
          translation: {
            text: result.definitions.map((entry, index) => `${index + 1}. ${entry.text}`).join("\n"),
            provider: "wiktionary",
            error: result.error,
          },
          definitions: result.definitions,
        });
      } catch (error) {
        if (closedRef.current) return;
        setCurrentEnrichment(failedEnrichment(text, error instanceof ApiClientError ? error.message : "Nie udało się pobrać definicji."));
      }
      setPhase("preview");
      return;
    }

    try {
      const { response, key } = await lookupMutation.mutateAsync({ text, force });
      if (closedRef.current) return;

      if (inputLanguage === "pl") {
        const duplicate =
          (await findWordByText(dictionary.id, response.word)) ??
          (response.baseWord
            ? await findWordByText(dictionary.id, response.baseWord)
            : undefined);
        if (closedRef.current) return;
        if (duplicate) {
          setInputError(`Słowo „${duplicate.originalWord}” już istnieje w tym słowniku.`);
          return;
        }
      }

      setCurrentEnrichment(response);
      setPhase("preview");

      const hasUsableExample = response.examples.some(
        (example) => example.text.trim() && example.translation.trim(),
      );
      if (!hasUsableExample) {
        void loadExamples(response.baseWord ?? response.word, key);
      }
    } catch (error) {
      if (closedRef.current) return;
      const message =
        error instanceof ApiClientError
          ? error.message
          : "Nie udało się pobrać danych. Wpisz tłumaczenie ręcznie.";

      if (inputLanguage === "pl") {
        setInputError(message);
        return;
      }

      setCurrentEnrichment(failedEnrichment(text, message));
      setPhase("preview");

      const key = lookupKey(
        inputLanguage,
        "pl",
        normalizeWord(text),
      );
      void loadExamples(text, key);
    }
  }

  function retryExamples() {
    const current = enrichmentRef.current;
    if (!current || !sourceLanguage) return;

    const key = lookupKey(
      inputLanguage,
      inputLanguage === "pl" ? sourceLanguage ?? "pl" : "pl",
      normalizeWord(word),
    );
    void loadExamples(current.baseWord ?? current.word, key);
  }

  useEffect(() => {
    if (!open || manual || !initialWord.trim() || autoStartedRef.current) return;
    autoStartedRef.current = true;
    void runLookup(false);
    // This dialog is keyed by dictionary and initialWord; the first render
    // already contains the exact lookup value that should be submitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialWord, manual, open]);

  function handleInputSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lookupPending) return;
    void runLookup(false);
  }

  function handleClose() {
    closedRef.current = true;
    if (!savedWordIdRef.current) cancelExamples();
    onOpenChange(false);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      closedRef.current = true;
      if (!savedWordIdRef.current) cancelExamples();
      if (phase === "preview") {
        setPhase("input");
        if (!savedWordIdRef.current) setCurrentEnrichment(null);
      }
    }
    onOpenChange(nextOpen);
  }

  function chooseInputLanguage(nextLanguage: LanguageCode) {
    setDirectionDialogOpen(false);
    setInputError(null);
    if (nextLanguage === inputLanguage) return;

    setInputLanguage(nextLanguage);
    if (phase === "preview") {
      const suggestedInput =
        nextLanguage === "pl"
          ? enrichment?.translation.text
          : enrichment?.word;
      if (suggestedInput) setWord(suggestedInput);
      setCurrentEnrichment(null);
      setPhase("input");
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        {phase === "input" || !enrichment ? (
          <>
            <DialogHeader>
              <DialogTitle>Dodaj słowo</DialogTitle>
              <DialogDescription>
                {sourceLanguage
                  ? inputLanguage === "pl"
                    ? `Wpisz słowo po polsku. Przetłumaczymy je na ${LANGUAGES[sourceLanguage].name} i dodamy do tego słownika.`
                    : `Wpisz słowo po ${LANGUAGES[sourceLanguage].adjective}. Domyślnie tłumaczymy je na polski.`
                  : "Wpisz słowo. Poszukamy definicji w polskim Wikisłowniku. Możesz ją też wpisać ręcznie."}
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleInputSubmit} className="grid gap-5">
              {sourceLanguage ? (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-muted/30 px-3.5 py-3">
                  <div>
                    <p className="text-[10px] font-semibold tracking-[0.12em] text-muted-foreground uppercase">
                      Język wpisywania
                    </p>
                    <p className="mt-0.5 text-sm font-medium">
                      {LANGUAGES[inputLanguage].name}
                      {inputLanguage === sourceLanguage ? " · domyślnie" : ""}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDirectionDialogOpen(true)}
                    disabled={lookupPending}
                  >
                    Zmień język
                  </Button>
                </div>
              ) : null}

              <div className="grid gap-2">
                <Label htmlFor="new-word">
                  {sourceLanguage
                    ? `Słowo po ${LANGUAGES[inputLanguage].adjective}`
                    : "Słowo"}
                </Label>
                <Input
                  id="new-word"
                  value={word}
                  onChange={(event) => {
                    setWord(event.target.value);
                    setInputError(null);
                  }}
                  placeholder={
                    inputLanguage === "pl"
                      ? "np. pies"
                      : sourceLanguage === "es"
                        ? "np. asombroso"
                        : sourceLanguage === "en"
                          ? "np. wholesome"
                          : sourceLanguage === "de"
                            ? "np. Hund"
                            : sourceLanguage === "fr"
                              ? "np. chien"
                              : "np. słowo"
                  }
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="search"
                  maxLength={80}
                  disabled={lookupPending}
                  aria-invalid={Boolean(inputError)}
                  className="h-14 text-lg"
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {sourceLanguage
                    ? inputLanguage === "pl"
                      ? "Wynik zapisze się na fiszce tak samo jak przy wpisaniu słowa w języku obcym."
                      : "Sprawdzimy tłumaczenie oraz przykładowe zdanie. Przed zapisem możesz poprawić polskie znaczenie."
                    : "Możesz dodać słowo z tłumaczeniem."}
                </p>
              </div>

              {inputError ? (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/[0.06] px-3.5 py-3 text-sm text-destructive"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {inputError}
                </p>
              ) : null}

              {lookupPending ? (
                <div role="status" className="flex items-center gap-2.5 rounded-xl border border-border bg-muted/50 px-3.5 py-3 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-primary" />
                  {dictionary.isNative ? "Szukam definicji…" : "Szukam tłumaczenia…"}
                </div>
              ) : null}

              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline" disabled={lookupPending}>
                    Anuluj
                  </Button>
                </DialogClose>
                <Button type="submit" disabled={lookupPending}>
                  {lookupPending ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <Search />
                  )}
                  Sprawdź słowo
                </Button>
              </DialogFooter>
            </form>
          </>
        ) : (
          <WordPreviewForm
            key={enrichment.fetchedAt}
            dictionary={dictionary}
            enrichment={enrichment}
            manual={manual}
            setIds={setIds}
            sets={sets}
            retrying={lookupPending}
            examplesLoading={examplesLoading}
            onRetry={() => {
              void runLookup(true);
            }}
            onRetryExamples={retryExamples}
            onBack={() => {
              cancelExamples();
              setPhase("input");
              setCurrentEnrichment(null);
            }}
            onClose={handleClose}
            onChangeInputLanguage={() => setDirectionDialogOpen(true)}
            onSaved={(savedWord) => {
              savedWordIdRef.current = savedWord.id;
              const firstExample = enrichmentRef.current?.examples.find(
                (example) => example.text.trim() && example.translation.trim(),
              );

              if (firstExample && !savedWord.exampleSentence) {
                void attachExampleIfEmpty(savedWord.id, firstExample);
              } else if (
                !savedWord.exampleSentence &&
                sourceLanguage && !manual &&
                !examplesLoading
              ) {
                // The word was saved without waiting for a sentence. Keep
                // looking in the background and attach the first translated
                // result when it arrives.
                const current = enrichmentRef.current;
                const text = current?.baseWord ?? current?.word ?? savedWord.originalWord;
                const key = lookupKey(
                  inputLanguage,
                  inputLanguage === "pl" ? sourceLanguage : "pl",
                  normalizeWord(text),
                );
                void loadExamples(text, key);
              }

              onAdded?.();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
    <Dialog open={directionDialogOpen} onOpenChange={setDirectionDialogOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Zmień język wpisywania</DialogTitle>
          <DialogDescription>
            Domyślnie wpisujesz słowo w języku słownika. Możesz przełączyć się na polski.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {sourceLanguage ? (
            <Button
              type="button"
              variant={inputLanguage === sourceLanguage ? "default" : "outline"}
              className="h-auto justify-start py-3"
              onClick={() => chooseInputLanguage(sourceLanguage)}
            >
              Wpisuję po {LANGUAGES[sourceLanguage].adjective} · domyślnie
            </Button>
          ) : null}
          <Button
            type="button"
            variant={inputLanguage === "pl" ? "default" : "outline"}
            className="h-auto justify-start py-3"
            onClick={() => chooseInputLanguage("pl")}
          >
            Wpisuję po polsku
          </Button>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setDirectionDialogOpen(false)}>
            Wróć
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}
