"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowLeft, ArrowRight, Flame } from "lucide-react";

import { AppHeader } from "@/components/app-header";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select-native";
import { db } from "@/db";
import { listDictionaries } from "@/db/dictionaries";
import type { Review, Word } from "@/db/types";
import { useCurrentTime } from "@/hooks/use-current-time";
import { difficultWords, learningStats } from "@/lib/learning";
import { DIFFICULT_SET_ID } from "@/lib/study-scope";
import { cn, pluralizePolish, wordCountLabel } from "@/lib/utils";

const dayLabel = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short" });

export function StatsScreen() {
  const [filter, setFilter] = useState("");
  const [days, setDays] = useState(7);
  const dictionaries = useLiveQuery(() => listDictionaries(), []);
  const selected = dictionaries?.find((dictionary) => dictionary.id === filter);
  const id = selected?.id;
  const data = useLiveQuery(
    () =>
      db.transaction("r", db.words, db.reviews, async () => ({
        id,
        words: await (id ? db.words.where("dictionaryId").equals(id) : db.words).toArray(),
        reviews: await (
          id ? db.reviews.where("dictionaryId").equals(id) : db.reviews
        ).toArray(),
      })),
    [id],
  );

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <Button asChild variant="ghost" size="sm" className="-ml-2 text-muted-foreground">
          <Link href="/">
            <ArrowLeft /> Wróć do słownika
          </Link>
        </Button>
        <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
          <h1 className="font-display text-4xl tracking-tight sm:text-5xl">
            Statystyki nauki
          </h1>
          <NativeSelect
            className="w-full sm:w-56"
            aria-label="Słownik"
            value={id ?? ""}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">Wszystkie słowniki</option>
            {dictionaries?.map((dictionary) => (
              <option key={dictionary.id} value={dictionary.id}>
                {dictionary.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        {!data || data.id !== id || !dictionaries ? (
          <p role="status" className="mt-10">
            Wczytuję statystyki…
          </p>
        ) : !data.words.length ? (
          <p className="mt-10 border-y py-8 text-muted-foreground">
            Dodaj pierwsze słowo w słowniku, aby zobaczyć postępy.
          </p>
        ) : (
          <ProgressReport
            key={id ?? "all"}
            words={data.words}
            reviews={data.reviews}
            days={days}
            setDays={setDays}
            dictionaries={dictionaries.filter((dictionary) => !id || dictionary.id === id)}
          />
        )}
      </main>
    </div>
  );
}

function ProgressReport({
  words,
  reviews,
  days,
  setDays,
  dictionaries,
}: {
  words: Word[];
  reviews: Review[];
  days: number;
  setDays: (days: number) => void;
  dictionaries: { id: string; name: string }[];
}) {
  const now = useCurrentTime();
  const stats = useMemo(
    () => learningStats(words, reviews, now, days),
    [words, reviews, now, days],
  );
  const hard = useMemo(() => difficultWords(words, reviews), [words, reviews]);
  const max = Math.max(1, ...stats.series.map((day) => day.count));
  return (
    <>
      <section aria-label="Aktywność" className="mt-8 border-y border-border py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-sm font-medium text-primary">
            <Flame className="size-4" aria-hidden="true" />
            {stats.streak
              ? `Seria · ${stats.streak} ${stats.streak === 1 ? "dzień" : "dni"}`
              : "Zacznij serię dzisiaj"}
          </div>
          <div className="flex rounded-xl bg-muted p-1" role="group" aria-label="Okres">
            {[7, 30].map((period) => (
              <Button
                key={period}
                variant={days === period ? "default" : "ghost"}
                size="sm"
                aria-pressed={days === period}
                onClick={() => setDays(period)}
              >
                {period} dni
              </Button>
            ))}
          </div>
        </div>
        <dl className="mt-7 grid grid-cols-3 gap-3">
          {[
            ["Odpowiedzi", stats.attempts],
            ["Skuteczność", stats.accuracy == null ? "—" : `${stats.accuracy}%`],
            ["Nowe słowa", stats.added],
          ].map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse gap-1">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-display text-3xl tabular-nums sm:text-4xl">{value}</dd>
            </div>
          ))}
        </dl>
        <figure className="mt-8" aria-label="Odpowiedzi w kolejnych dniach">
          <div
            className={cn(
              "flex h-32 items-end border-b bg-[repeating-linear-gradient(to_top,var(--border)_0px,transparent_1px,transparent_25%)]",
              days === 7 ? "gap-3 px-1 sm:gap-6" : "gap-1",
            )}
          >
            {stats.series.map(({ date, count, correct }) => (
              <div
                key={date.getTime()}
                aria-hidden="true"
                className="flex h-full flex-1 items-end justify-center"
              >
                <div
                  className="relative flex w-full max-w-14 items-end overflow-hidden rounded-t-md bg-[#cb8442]"
                  style={{ height: `${(count * 100) / max}%` }}
                >
                  <div
                    className="w-full bg-primary"
                    style={{ height: `${count ? (correct * 100) / count : 0}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div
            className="mt-2 flex justify-between text-[11px] text-muted-foreground"
            aria-hidden="true"
          >
            <span>{dayLabel.format(stats.series[0].date)}</span>
            <span>Dziś</span>
          </div>
          <figcaption className="mt-3 flex flex-wrap gap-4 text-xs">
            <span>
              <i className="mr-1.5 inline-block size-2 rounded-sm bg-primary" />
              Poprawne · {stats.correct}
            </span>
            <span>
              <i className="mr-1.5 inline-block size-2 rounded-sm bg-[#cb8442]" />
              Błędne · {stats.attempts - stats.correct}
            </span>
          </figcaption>
        </figure>
        <details className="mt-4 text-xs">
          <summary className="cursor-pointer py-2 font-medium">Dzień po dniu</summary>
          <table className="w-full text-right tabular-nums">
            <thead>
              <tr className="text-muted-foreground">
                <th className="py-2 text-left">Dzień</th>
                <th>Poprawne</th>
                <th>Błędne</th>
                <th>Nowe słowa</th>
              </tr>
            </thead>
            <tbody>
              {stats.series
                .slice()
                .reverse()
                .map(({ date, count, correct, added }) => (
                  <tr className="border-t" key={date.getTime()}>
                    <th className="py-2 text-left font-normal">{dayLabel.format(date)}</th>
                    <td>{correct}</td>
                    <td>{count - correct}</td>
                    <td>{added}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </details>
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
          Każda odpowiedź liczy się osobno. Historia dzienna obejmuje zapisane słowa od
          wprowadzenia statystyk. Starsze oceny pozostają na fiszkach.
        </p>
      </section>
      <section className="py-7">
        <h2 className="font-display text-2xl">Znajomość słów</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Łącznie {wordCountLabel(words.length)} · do powtórki teraz {stats.due}
        </p>
        <div className="mt-5 grid grid-cols-6 divide-x rounded-2xl border bg-card py-4 text-center">
          {stats.scores.map((value, score) => (
            <div key={score}>
              <p className="text-xs font-medium text-muted-foreground">{score} ★</p>
              <p className="mt-1 font-display text-xl">{value}</p>
            </div>
          ))}
        </div>
        {stats.next && (
          <p className="mt-3 text-xs text-muted-foreground">
            Kolejny termin ·{" "}
            {new Date(stats.next).toLocaleString("pl-PL", {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </p>
        )}
      </section>
      <section className="border-t pt-6">
        <h2 className="font-display text-2xl">Trudne słowa</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {hard.length
            ? "Ostatnia odpowiedź była błędna lub w pięciu ostatnich próbach wystąpiły co najmniej dwa błędy."
            : "Na razie nie ma słów wymagających dodatkowych ćwiczeń."}
        </p>
        {dictionaries.map(({ id, name }) => {
          const group = hard.filter((word) => word.dictionaryId === id);
          if (!group.length) return null;
          return (
            <div key={id} className="mt-5 rounded-2xl border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="break-words font-medium">
                  {name} · {group.length}{" "}
                  {pluralizePolish(group.length, "słowo", "słowa", "słów")}
                </h3>
                <Button asChild size="sm">
                  <Link
                    href={{
                      pathname: "/study",
                      query: { dictionary: id, set: DIFFICULT_SET_ID },
                    }}
                  >
                    Ćwicz <ArrowRight />
                  </Link>
                </Button>
              </div>
              <ul className="mt-3 divide-y text-sm">
                {group.slice(0, 5).map((word) => (
                  <li key={word.id} className="break-words py-2">
                    {word.originalWord}{" "}
                    <span className="text-muted-foreground">— {word.translation}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>
    </>
  );
}
