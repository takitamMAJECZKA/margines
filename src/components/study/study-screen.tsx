"use client";

import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Check,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  Play,
  RotateCcw,
  Sparkles,
  Undo2,
  Volume2,
} from "lucide-react";

import { KnowledgeStars } from "@/components/knowledge-stars";
import { QuizScreen } from "@/components/study/quiz-screen";
import { StudyScopeSelector } from "@/components/study/scope-selector";
import {
  StudyEmpty,
  StudyHeader,
  StudyScreenFallback,
} from "@/components/study/study-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { listDictionaries } from "@/db/dictionaries";
import { listSets, listWordsForSet } from "@/db/sets";
import type { Word, WordSet } from "@/db/types";
import {
  recordReview,
  restoreWordProgress,
  listWords,
  type WordProgress,
} from "@/db/words";
import { toast } from "sonner";
import { db } from "@/db";
import { dailyReviewWords, difficultWords, nextReview } from "@/lib/learning";
import { useCurrentTime } from "@/hooks/use-current-time";
import { useDatabaseReady } from "@/hooks/use-database-ready";
import { useDictionarySelection } from "@/hooks/use-dictionary-selection";
import { useSpeech } from "@/hooks/use-speech";
import { clozeSentence } from "@/lib/cloze";
import { booksForWords } from "@/lib/books";
import {
  DICTIONARY_COLOR_HEX,
  LANGUAGES,
  languagePairLabel,
} from "@/lib/languages";
import {
  DIFFICULT_SET_ID,
  isRecentSetId,
  recentWords,
  resolveStudySet,
} from "@/lib/study-scope";
import {
  readShowStudyExamples,
  saveUserPreferences,
  subscribeUserPreferences,
} from "@/lib/user-preferences";
import { cn, pluralizePolish, wordCountLabel } from "@/lib/utils";

import { NativeSelect } from "@/components/ui/select-native";
import { SpellingPractice, type Exercise } from "./spelling-practice";
import { shuffleWords, studyReducer } from "./session-reducer";
import { SwipeableCard } from "./swipeable-card";

type StudyMode = "standard" | "daily" | "quiz";

function translationSizeClass(text: string): string {
  const length = text.length;
  if (length < 45) return "text-[clamp(1.9rem,8vw,3.25rem)]";
  if (length < 105) return "text-[clamp(1.45rem,5.6vw,2.35rem)]";
  if (length < 180) return "text-base sm:text-xl";
  return "text-sm sm:text-lg";
}

function pairedPromptSizeClass(text: string): string {
  const length = text.length;
  if (length < 50) return "text-[clamp(1.5rem,5.6vw,2.1rem)]";
  if (length < 110) return "text-[clamp(1.25rem,4.6vw,1.75rem)]";
  if (length < 170) return "text-[clamp(1.05rem,3.8vw,1.4rem)]";
  return "text-sm sm:text-base";
}

export function StudyScreen() {
  const searchParams = useSearchParams();
  const initialSetId = searchParams.get("set");
  const initialDictionaryId = searchParams.get("dictionary");
  const modeParam = searchParams.get("mode");
  const mode: StudyMode =
    modeParam === "daily" ? "daily" : modeParam === "quiz" ? "quiz" : "standard";

  return (
    <StudyScreenContent
      key={`${initialDictionaryId ?? "selected"}:${initialSetId ?? "all"}:${mode}`}
      initialSetId={initialSetId}
      initialDictionaryId={initialDictionaryId}
      mode={mode}
    />
  );
}

function StudyScreenContent({
  initialSetId,
  initialDictionaryId,
  mode,
}: {
  initialSetId: string | null;
  initialDictionaryId: string | null;
  mode: StudyMode;
}) {
  const { ready } = useDatabaseReady();
  const now = useCurrentTime();
  const dictionaries = useLiveQuery(() => listDictionaries(), []);
  const { selected } = useDictionarySelection(dictionaries, initialDictionaryId);

  const sets = useLiveQuery(
    () => (selected ? listSets(selected.id) : Promise.resolve([] as WordSet[])),
    [selected?.id],
  );

  const [scopeId, setScopeId] = useState<string | null>(initialSetId);
  const dictionaryWords = useLiveQuery(
    () => (selected ? listWords(selected.id) : undefined),
    [selected?.id],
  );
  const books = useMemo(() => booksForWords(dictionaryWords ?? []), [dictionaryWords]);
  const scopes = useMemo(() => [...(sets ?? []), ...books], [sets, books]);
  const book = books.find((item) => item.id === scopeId);
  const scopedSet = useMemo(
    () => (scopeId ? resolveStudySet(scopes, scopeId, selected) : null),
    [scopeId, scopes, selected],
  );

  const scopedWords = useLiveQuery(
    () => {
      if (!selected || sets === undefined) return undefined;
      if (!scopeId || scopeId.startsWith("book:")) return [];
      if (scopeId === DIFFICULT_SET_ID) {
        return Promise.all([
          listWords(selected.id),
          db.reviews.where("dictionaryId").equals(selected.id).toArray(),
        ]).then(([words, history]) => difficultWords(words, history));
      }
      if (scopeId && isRecentSetId(scopeId)) {
        return listWords(selected.id).then(recentWords);
      }
      return scopedSet ? listWordsForSet(scopedSet.id) : listWords(selected.id);
    },
    [selected?.id, sets, scopeId, scopedSet?.id],
  );

  const words = !scopeId ? dictionaryWords : book?.words ?? scopedWords;

  const showExamples = useSyncExternalStore(
    subscribeUserPreferences,
    readShowStudyExamples,
    () => true,
  );

  function toggleExamples() {
    saveUserPreferences({ showStudyExamples: !showExamples });
  }

  const studyWords =
    words && mode === "daily" ? dailyReviewWords(words, now) : (words ?? []);

  const [exercise, setExercise] = useState<Exercise>("standard");
  const [practiceDeck, setPracticeDeck] = useState<Word[] | null>(null);
  const [session, dispatch] = useReducer(studyReducer, null);
  const isStudying = Boolean(session && !session.finished);
  const {
    supported: speechSupported,
    speakingKey,
    speak,
    stop: stopSpeech,
  } = useSpeech();

  /**
   * Review writes and their undos share one queue so a quick undo can never
   * overtake the answer it is meant to revert.
   */
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const previousProgressRef = useRef<Array<WordProgress | null>>([]);

  function enqueueWrite(task: () => Promise<unknown>) {
    writeQueueRef.current = writeQueueRef.current
      .then(async () => {
        await task();
      })
      .catch((error: unknown) => {
        console.error("Could not save study progress", error);
        toast.error("Nie udało się zapisać zmiany postępu. Odśwież stronę.");
      });
  }

  function startSession() {
    if (studyWords.length === 0) return;
    if (exercise !== "standard") {
      setPracticeDeck(shuffleWords(studyWords));
      return;
    }
    previousProgressRef.current = [];
    dispatch({
      type: "start",
      words: studyWords,
      mode: mode === "daily" ? "daily" : "standard",
    });
  }

  function resetSession() {
    previousProgressRef.current = [];
    dispatch({ type: "reset" });
  }

  function changeScope(id: string) {
    setScopeId(id || null);
    resetSession();
  }

  function answer(known: boolean) {
    if (!session?.current) return;

    const { id } = session.current;
    const isDaily = session.mode === "daily";
    const knowledgeScore = Math.max(
      0,
      Math.min(
        5,
        (session.current.knowledgeScore ?? 0) + (known ? 1 : -1),
      ),
    );
    const answerIndex = session.history.length;
    const progress = previousProgressRef.current;
    const reviewMode = session.mode;

    dispatch({
      type: "answer",
      known,
      ...(isDaily ? { knowledgeScore } : {}),
    });
    enqueueWrite(async () => {
      progress[answerIndex] = await recordReview(id, known, reviewMode);
    });
  }

  /**
   * Takes back the last swipe: the card returns as the current one and the
   * word's review counters (and daily knowledge score) go back to their values
   * from before the answer.
   */
  function undoLastAnswer() {
    if (!session) return;

    const entryIndex = session.history.length - 1;
    const entry = session.history[entryIndex];
    if (!entry) return;

    const progress = previousProgressRef.current;
    dispatch({ type: "undo" });
    enqueueWrite(async () => {
      const previous = progress[entryIndex];
      if (!previous) return;

      await restoreWordProgress(entry.answer.wordId, previous);
      progress.length = entryIndex;
    });
  }

  const currentWordId = session?.current?.id;

  useEffect(() => {
    stopSpeech();
  }, [currentWordId, stopSpeech]);

  useEffect(() => {
    if (!isStudying) return;

    const html = document.documentElement;
    const body = document.body;
    const scrollY = window.scrollY;
    const previousHtml = {
      overflow: html.style.overflow,
      overscrollBehavior: html.style.overscrollBehavior,
      touchAction: html.style.touchAction,
    };
    const previousBody = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
      overscrollBehavior: body.style.overscrollBehavior,
      touchAction: body.style.touchAction,
    };

    // Lock the document itself, including mobile browsers that continue to
    // scroll the body even when the study view has overflow hidden.
    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    html.style.touchAction = "none";
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    body.style.touchAction = "none";

    return () => {
      Object.assign(html.style, previousHtml);
      Object.assign(body.style, previousBody);
      window.scrollTo(0, scrollY);
    };
  }, [isStudying]);

  useEffect(() => {
    if (!session) return;

    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, select, button, a") ||
        target?.isContentEditable
      ) {
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "z"
      ) {
        event.preventDefault();
        undoLastAnswer();
        return;
      }

      if (session?.finished) return;

      if (!session?.revealed && (event.code === "Space" || event.key === "Enter")) {
        event.preventDefault();
        dispatch({ type: "reveal" });
        return;
      }

      if (event.key === "1") {
        event.preventDefault();
        answer(false);
      }

      if (event.key === "2") {
        event.preventDefault();
        answer(true);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // answer and undoLastAnswer are derived from the current session; the
    // listener is re-bound on each state change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  if (!ready || dictionaries === undefined || sets === undefined) {
    return <StudyScreenFallback />;
  }

  if (!selected) {
    return (
      <div className="flex min-h-dvh flex-col">
        <StudyHeader />
        <StudyEmpty
          title="Brak słowników"
          description="Utwórz najpierw słownik i dodaj do niego słowa, aby rozpocząć naukę."
        />
      </div>
    );
  }

  if (words === undefined || dictionaryWords === undefined) {
    return <StudyScreenFallback />;
  }

  if (practiceDeck && exercise !== "standard") {
    return <SpellingPractice initialWords={practiceDeck} dictionary={selected}
      exercise={exercise} onExit={() => setPracticeDeck(null)} />;
  }

  if (!session && mode !== "quiz" && words.length === 0 && scopeId === DIFFICULT_SET_ID) {
    return (
      <div className="flex min-h-dvh flex-col">
        <StudyHeader />
        <StudyEmpty title="Brak trudnych słów" description="Trafiają tu słowa z ostatnią błędną odpowiedzią lub co najmniej dwoma błędami w pięciu ostatnich próbach." />
      </div>
    );
  }

  if (!session && words.length === 0 && mode !== "quiz") {
    return (
      <div className="flex min-h-dvh flex-col">
        <StudyHeader />
        {scopedSet ? (
          <StudyEmpty
            title="Ten zestaw jest pusty"
            description={
              isRecentSetId(scopedSet.id)
                ? `Słownik „${selected.name}” nie ma jeszcze słów, więc grupa „${scopedSet.name}” też jest pusta.`
                : `Dodaj słowa do zestawu „${scopedSet.name}” na stronie głównej, aby uczyć się ich fiszkami.`
            }
          />
        ) : (
          <StudyEmpty
            title="Ten słownik jest pusty"
            description={`Dodaj słowa do słownika „${selected.name}”, aby uczyć się ich fiszkami.`}
          />
        )}
      </div>
    );
  }

  if (mode === "quiz") {
    return (
      <QuizScreen
        dictionary={selected}
        wordSet={scopedSet}
        words={words}
        dictionaryWords={dictionaryWords}
        sets={scopes}
        onChangeScope={changeScope}
      />
    );
  }

  const next = nextReview(words, now);

  const total = session?.cards.length ?? studyWords.length;
  const knownCount = session?.knownIds.length ?? 0;
  const completedCount = session?.mode === "daily" ? session.attempts : knownCount;
  const progress = total === 0 ? 0 : Math.round((completedCount / total) * 100);
  const clozePrompt =
    showExamples &&
    session?.current &&
    !selected.isNative &&
    session.current.exampleSentence
      ? clozeSentence(session.current, selected.sourceLanguage)
      : null;
  const contextLabel = scopedSet
    ? isRecentSetId(scopedSet.id)
      ? "30 najnowszych słów"
      : "tylko ten zestaw"
    : null;

  return (
    <div className="flex min-h-dvh flex-col">
      <StudyHeader />

      {!session ? (
        <main className="mx-auto w-full max-w-xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
          <p className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
            {mode === "daily" ? "Codzienna powtórka" : "Tryb nauki"}
          </p>
          <h1 className="mt-2 font-display text-4xl font-medium tracking-[-0.03em] sm:text-5xl">
            Gotowy na powtórkę?
          </h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
            {mode === "daily"
              ? "Powtarzaj słowa, którym nadszedł termin. Każde pojawi się raz; ocena zmieni wynik znajomości."
              : "Wybierz fiszki, wpisywanie słów z pamięci albo dyktando. W tych ćwiczeniach gwiazdki pozostają bez zmian."}
          </p>

          <div className="mt-8 rounded-3xl border border-border bg-card p-5 shadow-card">
            {mode === "standard" && (
              <div className="mb-5 grid gap-2">
                <label htmlFor="exercise" className="text-sm font-medium">Sposób nauki</label>
                <NativeSelect id="exercise" value={exercise} onChange={(event) => setExercise(event.target.value as Exercise)}>
                  <option value="standard">Fiszki</option>
                  <option value="writing">Pisanie z pamięci</option>
                  <option value="listening" disabled={!speechSupported}>Dyktando ze słuchu</option>
                </NativeSelect>
              </div>
            )}
            <StudyScopeSelector
              sets={scopes}
              value={scopedSet?.id ?? ""}
              onChange={changeScope}
            />

            <div className="mt-5 flex items-center gap-3.5 border-t border-dashed border-border pt-5">
              <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                {scopedSet ? (
                  <FolderOpen className="size-5" aria-hidden="true" />
                ) : (
                  <Layers className="size-5" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="size-1.5 rounded-full"
                    style={{
                      backgroundColor: DICTIONARY_COLOR_HEX[selected.color],
                    }}
                  />
                  <p className="truncate font-display text-xl font-medium">
                    {scopedSet?.name ?? selected.name}
                  </p>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {languagePairLabel(
                    selected.sourceLanguage,
                    selected.targetLanguage,
                    selected.isNative,
                  )}{" "}
                  · {wordCountLabel(studyWords.length)}
                  {contextLabel ? ` · ${contextLabel}` : ""}
                </p>
              </div>
              <Badge variant="secondary" className="shrink-0">
                {studyWords.length}{" "}
                {pluralizePolish(studyWords.length, "fiszka", "fiszki", "fiszek")}
              </Badge>
            </div>

            <div className="mt-5 border-t border-dashed border-border pt-4 text-xs leading-relaxed text-muted-foreground">
              {mode === "daily" ? (
                <>
                  Nowe słowa są dostępne od razu. Po odpowiedzi z wynikiem 0 wrócą za 10 min. Kolejne poziomy to 3 h, 24 h, 3 dni, tydzień i 20 dni.
                  W codziennej powtórce błędna odpowiedź odejmuje punkt, poprawna dodaje punkt.
                </>
              ) : (
                exercise === "writing" ? "Przeczytaj znaczenie i wpisz słowo. Po sesji możesz powtórzyć same błędy." :
                exercise === "listening" ? "Posłuchaj wymowy i zapisz słowo. Jeśli nie słyszysz głosu, skorzystaj z podpowiedzi." :
                "Front pokazuje polskie tłumaczenie. Przesuń fiszkę w lewo, jeśli nie znasz słowa, albo w prawo, jeśli je znasz — bez odwracania karty."
              )}
            </div>

            {exercise === "standard" && <button
              type="button"
              role="switch"
              aria-checked={showExamples}
              onClick={toggleExamples}
              className="mt-4 flex w-full items-center justify-between gap-3 rounded-2xl border border-border/80 bg-secondary/40 px-3.5 py-2.5 text-left outline-none transition-colors hover:bg-secondary/70 focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                {showExamples ? (
                  <Eye className="size-4 shrink-0 text-primary" aria-hidden="true" />
                ) : (
                  <EyeOff
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    Przykładowe zdania
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    {showExamples
                      ? "Włączone — fiszki pokazują zapisane zdania"
                      : "Wyłączone — tylko słowo i tłumaczenie"}
                  </span>
                </span>
              </span>
              <span
                className={cn(
                  "relative h-6 w-11 shrink-0 rounded-full transition-colors",
                  showExamples ? "bg-primary" : "bg-muted-foreground/30",
                )}
                aria-hidden="true"
              >
                <span
                  className={cn(
                    "absolute top-0.5 size-5 rounded-full bg-background shadow transition-[left]",
                    showExamples ? "left-[1.375rem]" : "left-0.5",
                  )}
                />
              </span>
            </button>}
          </div>

          {mode === "daily" && studyWords.length === 0 ? (
            <p role="status" className="mt-5 text-center text-sm text-muted-foreground">
              Wszystko powtórzone. {next && `Następna powtórka ${new Date(next).toLocaleString("pl-PL", { dateStyle: "medium", timeStyle: "short" })}.`}
            </p>
          ) : null}
          <Button
            type="button"
            size="lg"
            disabled={studyWords.length === 0}
            onClick={startSession}
            className="mt-4 h-13 w-full text-[0.95rem]"
          >
            <Play />
            {mode === "daily" ? "Rozpocznij codzienną powtórkę" : "Rozpocznij sesję"}
          </Button>

          {exercise === "standard" && <div className="mt-5 flex items-center justify-center gap-3 text-xs text-muted-foreground">
            <span className="hidden items-center gap-1 sm:flex">
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10px]">
                Spacja
              </kbd>
              odsłania
            </span>
            <span className="hidden h-3 w-px bg-border sm:block" />
            <span className="hidden items-center gap-1 sm:flex">
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10px]">
                1
              </kbd>
              /{" "}
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10px]">
                2
              </kbd>
              ocenia
            </span>
            <span className="hidden h-3 w-px bg-border sm:block" />
            <span className="hidden items-center gap-1 sm:flex">
              <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-sans text-[10px]">
                Ctrl
              </kbd>
              +
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-sans text-[10px]">
                Z
              </kbd>
              cofa
            </span>
            <Link href="/" className="underline decoration-border underline-offset-4 hover:text-foreground">
              Wróć do słownika
            </Link>
          </div>}
        </main>
      ) : session.finished ? (
        <StudySummary
          session={session}
          mode={session.mode}
          contextName={scopedSet?.name ?? selected.name}
          onRestart={startSession}
          onUndo={undoLastAnswer}
          canRestart={studyWords.length > 0}
          onChangeScope={resetSession}
        />
      ) : (
        <main className="mx-auto w-full max-w-xl flex-1 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-9 sm:pb-10">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="truncate font-medium text-foreground">
              {scopedSet?.name ?? selected.name}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {session.mode === "daily"
                ? `${completedCount} / ${total} powtórzone`
                : `${knownCount} / ${total} opanowane`}
            </span>
          </div>

          <div
            role="progressbar"
            aria-label="Postęp sesji"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={knownCount}
            className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>

          {session.current ? (
            <div
              key={`${session.current.id}-${session.attempts}`}
              className="mt-7 animate-in duration-200 fade-in-0 slide-in-from-bottom-1"
            >
              <SwipeableCard
                enabled
                onAnswer={answer}
                className="rounded-3xl border border-border bg-card shadow-card"
              >
                <div className="flex items-center justify-between border-b border-border/60 px-5 py-3.5 sm:px-6">
                <Badge variant="outline" className="tracking-[0.12em]">
                  {LANGUAGES[selected.sourceLanguage].short} →{" "}
                  {LANGUAGES[selected.targetLanguage].short}
                </Badge>
                <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  {session.mode === "daily" ? (
                    <>
                      <KnowledgeStars score={session.current.knowledgeScore ?? 0} />
                      <span>· pozostało {session.queue.length}</span>
                    </>
                  ) : (
                    `Pozostało ${session.queue.length}`
                  )}
                </span>
              </div>

              {!session.revealed ? (
                <button
                  type="button"
                  onClick={() => dispatch({ type: "reveal" })}
                  className="flex min-h-[20rem] w-full flex-col items-center justify-center px-5 py-7 text-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 sm:min-h-[25rem] sm:px-7 sm:py-10"
                >
                  <span className="text-[10px] font-semibold tracking-[0.18em] text-muted-foreground uppercase">
                    {LANGUAGES[selected.targetLanguage].name}
                  </span>
                  {clozePrompt && session.current.exampleTranslation ? (
                    <div className="mt-3 w-full max-w-full px-1 py-1 sm:px-2">
                      <p className={`text-balance font-display leading-[1.3] font-medium tracking-[-0.025em] whitespace-pre-line break-words text-foreground/85 ${pairedPromptSizeClass(session.current.exampleTranslation)}`}>
                        {session.current.exampleTranslation}
                      </p>
                    </div>
                  ) : null}
                  {clozePrompt ? (
                    <div className="mt-4 w-full max-w-full px-1 py-2 sm:px-2">
                      <p className="mb-2 text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                        {LANGUAGES[selected.sourceLanguage].name} · uzupełnij słowo
                      </p>
                      <p className={`text-balance font-display leading-[1.3] font-medium tracking-[-0.025em] whitespace-pre-line break-words ${pairedPromptSizeClass(clozePrompt)}`}>
                        „{clozePrompt}”
                      </p>
                    </div>
                  ) : (
                    <div className="mt-4 w-full max-w-full px-1 py-2 sm:px-2">
                      <p className={`text-balance font-display leading-[1.25] font-medium tracking-[-0.03em] whitespace-pre-line break-words ${translationSizeClass(session.current.translation)}`}>
                        {session.current.translation}
                      </p>
                    </div>
                  )}
                  {clozePrompt ? (
                    <div className="mt-2 w-full max-w-full px-1 py-1 sm:px-2">
                      <p className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                        Po polsku
                      </p>
                      <p className={`mt-1 text-balance font-display leading-[1.3] font-medium tracking-[-0.025em] whitespace-pre-line break-words text-foreground/85 ${pairedPromptSizeClass(clozePrompt)}`}>
                        {session.current.translation}
                      </p>
                    </div>
                  ) : null}
                  <span className="mt-6 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Eye className="size-3.5" aria-hidden="true" />
                    Dotknij, aby odsłonić · przesuń, aby ocenić
                  </span>
                </button>
              ) : (
                <div className="flex min-h-[20rem] flex-col items-center justify-center px-5 py-7 text-center duration-200 animate-in fade-in-0 slide-in-from-bottom-1 sm:min-h-[25rem] sm:px-7 sm:py-10">
                  <span className="text-[10px] font-semibold tracking-[0.18em] text-muted-foreground uppercase">
                    {LANGUAGES[selected.sourceLanguage].name}
                  </span>
                  <div className="mt-3 flex max-w-full min-w-0 items-center justify-center gap-2">
                    <p className={`min-w-0 max-w-full text-balance py-1 font-display leading-[1.25] font-medium tracking-[-0.03em] whitespace-pre-line break-words ${pairedPromptSizeClass(session.current.exampleSentence || session.current.originalWord)}`}>
                      {session.current.originalWord}
                    </p>
                    {speechSupported ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        data-swipe-ignore
                        onClick={() => {
                          if (!session.current) return;
                          speak(
                            session.current.originalWord,
                            selected.sourceLanguage,
                            `${session.current.id}:word`,
                          );
                        }}
                        aria-label="Przeczytaj słowo na głos"
                        title="Przeczytaj słowo na głos"
                        className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                      >
                        <Volume2
                          className={
                            speakingKey === `${session.current.id}:word`
                              ? "animate-pulse"
                              : undefined
                          }
                        />
                      </Button>
                    ) : null}
                  </div>
                  <div className="my-3 h-px w-14 bg-border" />
                  <p className="text-balance whitespace-pre-line text-sm text-muted-foreground">
                    {session.current.translation}
                  </p>

                  {showExamples && session.current.exampleSentence ? (
                    <blockquote className="mx-auto mt-4 w-full max-w-md border-t border-border/70 px-1 py-3 sm:px-2">
                      <p className={`text-balance font-display leading-[1.3] font-medium tracking-[-0.025em] whitespace-pre-line break-words text-foreground/85 ${pairedPromptSizeClass(session.current.exampleSentence)}`}>
                        „{session.current.exampleSentence}”
                      </p>
                      {session.current.exampleType === "manual" && session.current.exampleSource ? (
                        <p className="mt-2 text-xs text-muted-foreground">
                          {session.current.exampleSource} {session.current.exampleAttribution}
                        </p>
                      ) : null}
                      {session.current.exampleTranslation ? (
                        <p className="mt-2 border-t border-border/50 pt-2 text-sm leading-relaxed text-foreground/80 sm:text-base">
                          <span className="font-medium text-muted-foreground/80">
                            Po polsku: {" "}
                          </span>
                          {session.current.exampleTranslation}
                        </p>
                      ) : null}
                      {speechSupported ? (
                        <div className="mt-2 flex justify-center">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            data-swipe-ignore
                            onClick={() => {
                              if (!session.current) return;
                              speak(
                                session.current.exampleSentence,
                                selected.sourceLanguage,
                                `${session.current.id}:sentence`,
                              );
                            }}
                            aria-label="Przeczytaj zdanie na głos"
                            title="Przeczytaj zdanie na głos"
                            className="h-8 rounded-full px-3 text-[11px] text-muted-foreground hover:text-foreground"
                          >
                            <Volume2
                              className={
                                speakingKey === `${session.current.id}:sentence`
                                  ? "animate-pulse"
                                  : undefined
                              }
                            />
                            Posłuchaj zdania
                          </Button>
                        </div>
                      ) : null}
                    </blockquote>
                  ) : null}
                </div>
              )}

              <div
                data-swipe-ignore
                className="border-t border-border/60 p-4 sm:p-5"
              >
                {!session.revealed ? (
                  <Button
                    type="button"
                    onClick={() => dispatch({ type: "reveal" })}
                    className="h-12 w-full"
                  >
                    <Eye />
                    Pokaż słowo
                  </Button>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => answer(false)}
                      aria-keyshortcuts="1"
                      className="h-12 border-destructive/25 text-destructive hover:bg-destructive/[0.06] hover:text-destructive"
                    >
                      <RotateCcw />
                      Nie znam
                      <kbd className="ml-1 hidden rounded border border-current/20 px-1 font-sans text-[10px] opacity-60 sm:inline">
                        1
                      </kbd>
                    </Button>
                    <Button
                      type="button"
                      onClick={() => answer(true)}
                      aria-keyshortcuts="2"
                      className="h-12"
                    >
                      <Check />
                      Znam
                      <kbd className="ml-1 hidden rounded border border-current/20 px-1 font-sans text-[10px] opacity-60 sm:inline">
                        2
                      </kbd>
                    </Button>
                  </div>
                )}
              </div>
              </SwipeableCard>
            </div>
          ) : null}

          {session.history.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              onClick={undoLastAnswer}
              aria-keyshortcuts="Control+Z"
              className="mt-4 h-12 w-full"
            >
              <Undo2 />
              Cofnij ostatnią fiszkę
            </Button>
          ) : null}

          <p className="mt-5 text-center text-[11px] leading-relaxed text-muted-foreground">
            Przesuń fiszkę w lewo, aby powtórzyć, albo w prawo, aby oznaczyć ją jako
            znaną. {session.mode === "daily" ? "Każdą kartę zobaczysz tylko raz." : "„Nie znam” wraca na koniec sesji."}
          </p>
        </main>
      )}
    </div>
  );
}

function StudySummary({
  session,
  mode,
  contextName,
  onRestart,
  onUndo,
  canRestart,
  onChangeScope,
}: {
  session: NonNullable<ReturnType<typeof studyReducer>>;
  mode: "standard" | "daily";
  contextName: string;
  onRestart: () => void;
  onUndo: () => void;
  canRestart: boolean;
  onChangeScope: () => void;
}) {
  const total = session.cards.length;
  const firstTry = session.firstTryKnownIds.length;
  const firstTryPercent = total > 0 ? Math.round((firstTry / total) * 100) : 0;
  const missedWords = session.cards
    .filter((word) => (session.misses[word.id] ?? 0) > 0)
    .sort((a, b) => (session.misses[b.id] ?? 0) - (session.misses[a.id] ?? 0));

  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
      <div className="flex flex-col items-center text-center">
        <div className="flex size-16 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Sparkles className="size-7" aria-hidden="true" />
        </div>
        <p className="mt-6 text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
          {contextName}
        </p>
        <h1 className="mt-2 font-display text-4xl font-medium tracking-[-0.03em]">
          Sesja ukończona
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {mode === "daily"
            ? "Dzisiejsza powtórka zakończona. Wyniki znajomości zostały zaktualizowane."
            : "Wszystkie fiszki z tej sesji są już oznaczone jako znane."}
        </p>
      </div>

      <div className={`mt-8 grid ${mode === "daily" ? "grid-cols-2" : "grid-cols-3"} divide-x divide-border rounded-2xl border border-border bg-card py-4 shadow-card`}>
        <div className="px-3 text-center">
          <p className="font-display text-2xl font-medium">{total}</p>
          <p className="mt-0.5 text-[10px] tracking-wide text-muted-foreground uppercase">
            {pluralizePolish(total, "słowo", "słowa", "słów")}
          </p>
        </div>
        <div className="px-3 text-center">
          <p className="font-display text-2xl font-medium">
            {mode === "daily" ? session.knownIds.length : session.attempts}
          </p>
          <p className="mt-0.5 text-[10px] tracking-wide text-muted-foreground uppercase">
            {mode === "daily"
              ? "poprawne"
              : pluralizePolish(session.attempts, "odpowiedź", "odpowiedzi", "odpowiedzi")}
          </p>
        </div>
        {mode === "standard" ? (
          <div className="px-3 text-center">
            <p className="font-display text-2xl font-medium">{firstTryPercent}%</p>
            <p className="mt-0.5 text-[10px] tracking-wide text-muted-foreground uppercase">
              za 1. razem
            </p>
          </div>
        ) : null}
      </div>

      {mode === "daily" ? (
        <div className="mt-6 rounded-2xl border border-border bg-card/60 p-5">
          <h2 className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
            Poziom znajomości po powtórce
          </h2>
          <ul className="mt-3 divide-y divide-border/70">
            {session.cards.map((word) => (
              <li
                key={word.id}
                className="flex items-center justify-between gap-3 py-2.5 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium">{word.originalWord}</span>
                  <span className="text-muted-foreground"> — {word.translation}</span>
                </span>
                <KnowledgeStars score={word.knowledgeScore ?? 0} className="shrink-0" />
              </li>
            ))}
          </ul>
        </div>
      ) : missedWords.length > 0 ? (
        <div className="mt-6 rounded-2xl border border-border bg-card/60 p-5">
          <h2 className="text-[10px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
            Wymagały powtórki
          </h2>
          <ul className="mt-3 divide-y divide-border/70">
            {missedWords.map((word) => (
              <li
                key={word.id}
                className="flex items-center justify-between gap-3 py-2.5 text-sm"
              >
                <span className="min-w-0">
                  <span className="font-medium">{word.originalWord}</span>
                  <span className="text-muted-foreground"> — {word.translation}</span>
                </span>
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {session.misses[word.id]}×
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="mt-6 rounded-2xl border border-emerald-600/15 bg-emerald-600/[0.055] px-4 py-3.5 text-center text-sm text-emerald-800 dark:text-emerald-300">
          Wszystkie słowa znałeś od pierwszego razu. Świetnie!
        </p>
      )}

      <div className="mt-7 grid gap-2.5 sm:grid-cols-2">
        <Button type="button" size="lg" onClick={onRestart} disabled={!canRestart}>
          <RotateCcw />
          {canRestart ? "Ucz się ponownie" : "Brak kolejnych słów"}
        </Button>
        <Button type="button" size="lg" variant="outline" onClick={onChangeScope}>
          Zmień zakres
        </Button>
      </div>

      {session.history.length > 0 ? (
        <Button
          type="button"
          variant="ghost"
          onClick={onUndo}
          aria-keyshortcuts="Control+Z"
          className="mt-2.5 w-full text-muted-foreground"
        >
          <Undo2 />
          Cofnij ostatnią fiszkę
        </Button>
      ) : null}

      <div className="mt-5 text-center">
        <Link
          href="/"
          className="text-xs text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground"
        >
          Wróć do słownika
        </Link>
      </div>
    </main>
  );
}
