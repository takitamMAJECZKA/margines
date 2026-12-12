"use client";

import { useState } from "react";
import { ArrowRight, RotateCcw, Volume2 } from "lucide-react";
import { toast } from "sonner";
import type { Dictionary, Word } from "@/db/types";
import { recordReview } from "@/db/words";
import { useSpeech } from "@/hooks/use-speech";
import { LANGUAGES } from "@/lib/languages";
import { normalizeWord, wordCountLabel } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StudyHeader } from "./study-layout";
import { shuffleWords } from "./session-reducer";

export type Exercise = "standard" | "writing" | "listening";

export function SpellingPractice({
  initialWords,
  dictionary,
  exercise,
  onExit,
}: {
  initialWords: Word[];
  dictionary: Dictionary;
  exercise: Exclude<Exercise, "standard">;
  onExit: () => void;
}) {
  const [cards, setCards] = useState(initialWords);
  const [index, setIndex] = useState(0);
  const [misses, setMisses] = useState<Word[]>([]);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [hint, setHint] = useState(false);
  const { speak, stop, speakingKey } = useSpeech();
  const word = cards[index];
  const listen = exercise === "listening";
  const solved = result !== null;

  async function check(skip: boolean) {
    if (saving || solved || !word) return;
    const correct = !skip && normalizeWord(answer) === normalizeWord(word.originalWord);
    setSaving(true);
    try {
      await recordReview(word.id, correct, exercise);
      if (!correct) setMisses((items) => [...items, word]);
      setResult(correct);
    } catch {
      toast.error("Nie udało się zapisać odpowiedzi. Spróbuj ponownie.");
    } finally {
      setSaving(false);
    }
  }

  function next() {
    stop();
    setAnswer("");
    setResult(null);
    setHint(false);
    setIndex(index + 1);
  }

  return (
    <div className="min-h-dvh">
      <StudyHeader />
      <main className="mx-auto max-w-xl px-4 py-9">
        <p className="text-xs font-medium tracking-widest text-muted-foreground uppercase">
          {dictionary.name} · {listen ? "Dyktando" : "Pisanie"}
        </p>
        {word ? (
          <form
            className="mt-4 grid gap-5 rounded-3xl border bg-card p-5 shadow-card sm:p-8"
            onSubmit={(event) => {
              event.preventDefault();
              if (solved) next();
              else if (answer.trim()) void check(false);
            }}
          >
            <div className="flex items-center justify-between gap-4 text-xs text-muted-foreground">
              <h1>
                {listen ? "Zapisz usłyszane słowo" : "Podaj słowo na podstawie znaczenia"}
              </h1>
              <span className="shrink-0 tabular-nums">
                {index + 1} / {cards.length}
              </span>
            </div>
            {listen && !solved ? (
              <div className="grid justify-items-center gap-2 py-4">
                <Button
                  type="button"
                  size="lg"
                  onClick={() => speak(word.originalWord, dictionary.sourceLanguage, word.id)}
                >
                  <Volume2 className={speakingKey ? "animate-pulse" : ""} />{" "}
                  {speakingKey ? "Odtwarzanie…" : "Posłuchaj"}
                </Button>
                {!hint && (
                  <Button type="button" variant="link" onClick={() => setHint(true)}>
                    Pokaż znaczenie
                  </Button>
                )}
              </div>
            ) : null}
            {(!listen || hint || solved) && (
              <p className="break-words text-center font-display text-2xl">
                {word.translation}
              </p>
            )}
            <div className="grid gap-2">
              <Label htmlFor="spelling">
                Odpowiedź po {LANGUAGES[dictionary.sourceLanguage].adjective}
              </Label>
              <Input
                key={word.id}
                id="spelling"
                lang={dictionary.sourceLanguage}
                maxLength={80}
                value={answer}
                readOnly={solved || saving}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                autoCapitalize="none"
                onChange={(event) => setAnswer(event.target.value)}
              />
              {!solved && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Uwzględnij rodzajnik i akcenty. Wielkość liter nie ma znaczenia.
                </p>
              )}
            </div>
            {solved ? (
              <div role="status" className="rounded-xl bg-muted p-4">
                <p className="text-sm font-medium">
                  {result ? "Dobrze!" : "Poprawna odpowiedź"}
                </p>
                <p className="break-words font-display text-2xl">{word.originalWord}</p>
                {word.exampleSentence && (
                  <p className="mt-2 break-words text-sm">„{word.exampleSentence}”</p>
                )}
              </div>
            ) : null}
            <Button type="submit" disabled={saving || (!solved && !answer.trim())}>
              {solved
                ? index === cards.length - 1
                  ? "Podsumowanie"
                  : "Następne słowo"
                : "Sprawdź"}{" "}
              <ArrowRight />
            </Button>
            {!solved && (
              <Button
                type="button"
                disabled={saving}
                variant="ghost"
                onClick={() => void check(true)}
              >
                Nie wiem
              </Button>
            )}
          </form>
        ) : (
          <section className="mt-8 grid gap-5">
            <h1 className="font-display text-3xl">Sesja ukończona</h1>
            <p>
              Poprawne odpowiedzi · {cards.length - misses.length} / {cards.length}
            </p>
            {misses.length > 0 && (
              <>
                <ul className="divide-y border-y">
                  {misses.map((item) => (
                    <li key={item.id} className="break-words py-3">
                      {item.originalWord} — {item.translation}
                    </li>
                  ))}
                </ul>
                <Button
                  onClick={() => {
                    setCards(shuffleWords(misses));
                    setIndex(0);
                    setMisses([]);
                  }}
                >
                  <RotateCcw /> Powtórz {wordCountLabel(misses.length)}
                </Button>
              </>
            )}
          </section>
        )}
        <Button
          type="button"
          disabled={saving}
          variant="outline"
          className="mt-5 w-full"
          onClick={() => {
            stop();
            onExit();
          }}
        >
          Zmień tryb nauki
        </Button>
      </main>
    </div>
  );
}
