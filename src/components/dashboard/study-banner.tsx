import Link from "next/link";
import { ArrowRight, BookOpenCheck, Layers, ListChecks } from "lucide-react";

import type { Dictionary, WordSet } from "@/db/types";
import { wordCountLabel } from "@/lib/utils";

const reviewDate = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short" });

export function StudyBanner({
  count,
  dueCount,
  nextDue,
  quizCount,
  wordSet,
  dictionary,
}: {
  count: number;
  dueCount: number;
  nextDue: number | null;
  quizCount: number;
  wordSet?: WordSet | null;
  dictionary: Dictionary;
}) {
  const scope = {
    dictionary: dictionary.id,
    ...(wordSet ? { set: wordSet.id } : {}),
  };

  return (
    <section aria-labelledby="review-heading" className="min-w-0 rounded-lg border border-primary/20 bg-primary/[0.065] px-5 py-5 sm:px-6 sm:py-6">
      <div className="flex items-center gap-3">
        <BookOpenCheck className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <h2 id="review-heading" className="font-display text-xl tracking-tight">Plan nauki</h2>
      </div>
      {count === 0 ? (
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">Zapisz pierwsze słowo, aby rozpocząć powtórki.</p>
      ) : (
        <>
          <Link
            href={{ pathname: "/study", query: { ...scope, mode: "daily" } }}
            className="mt-3 flex items-center justify-between gap-3 rounded-md py-2 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Codzienna powtórka</span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {dueCount ? `${wordCountLabel(dueCount)} do powtórki` : "Wszystko powtórzone"}
              </span>
              {!dueCount && nextDue !== null && (
                <time dateTime={new Date(nextDue).toISOString()} className="mt-1 block text-xs text-muted-foreground">
                  Następna powtórka {reviewDate.format(nextDue)}
                </time>
              )}
            </span>
            <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
          </Link>
          <div className="mt-2 flex flex-wrap gap-x-4 border-t border-primary/15 pt-2 text-xs">
            <Link href={{ pathname: "/study", query: scope }} className="inline-flex min-h-9 items-center gap-1.5 hover:text-primary hover:underline">
              <Layers className="size-3.5" aria-hidden="true" /> Fiszki i pisanie
            </Link>
            <Link href={{ pathname: "/study", query: { ...scope, mode: "quiz" } }} className="inline-flex min-h-9 items-center gap-1.5 hover:text-primary hover:underline">
              <ListChecks className="size-3.5" aria-hidden="true" /> Tryb ABCD{quizCount > 0 && ` · ${quizCount}`}
            </Link>
          </div>
        </>
      )}
    </section>
  );
}
