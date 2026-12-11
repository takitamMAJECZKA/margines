import type { Review, Word } from "@/db/types";

const INTERVALS = [10, 180, 1440, 3 * 1440, 7 * 1440, 20 * 1440];

export function dueAt(word: Word): number {
  if (word.lastDailyReviewAt == null) return 0;
  return word.lastDailyReviewAt + INTERVALS[word.knowledgeScore] * 60_000;
}

export function dailyReviewWords(words: Word[], now: number): Word[] {
  return words.filter((word) => dueAt(word) <= now);
}

export function nextReview(words: Word[], now: number): number | null {
  let next = Infinity;
  for (const word of words) {
    const due = dueAt(word);
    if (due > now && due < next) next = due;
  }
  return Number.isFinite(next) ? next : null;
}

/** Count calendar days in local time even across clock changes. */
function dayNumber(time: number) {
  const date = new Date(time);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function difficultWords(words: Word[], reviews: Review[]): Word[] {
  const recent = new Map<string, Review[]>();
  for (const review of reviews) {
    const answers = recent.get(review.wordId) ?? [];
    answers.push(review);
    answers.sort((a, b) => b.reviewedAt - a.reviewedAt);
    if (answers.length > 5) answers.pop();
    recent.set(review.wordId, answers);
  }
  return words
    .map((word) => ({
      word,
      misses: recent.get(word.id)?.filter((review) => !review.known).length ?? 0,
    }))
    .filter(({ word, misses }) => word.lastReviewKnown === false || misses >= 2)
    .sort((a, b) => b.misses - a.misses)
    .map(({ word }) => word);
}

export function learningStats(words: Word[], reviews: Review[], now: number, days: number) {
  const today = dayNumber(now);
  const active = new Set<number>();
  const series = Array.from({ length: days }, (_, i) => {
    const date = new Date(now);
    date.setDate(date.getDate() - days + 1 + i);
    return { date, count: 0, correct: 0, added: 0 };
  });
  const forDate = (time: number) => series[dayNumber(time) - today + days - 1];
  let attempts = 0;
  let correct = 0;
  for (const review of reviews) {
    active.add(dayNumber(review.reviewedAt));
    const day = forDate(review.reviewedAt);
    if (!day) continue;
    day.count++;
    attempts++;
    if (review.known) {
      day.correct++;
      correct++;
    }
  }
  let streak = 0;
  let cursor = active.has(today) ? today : today - 1;
  while (active.has(cursor--)) streak++;
  const scores = Array<number>(6).fill(0);
  let added = 0;
  for (const word of words) {
    scores[word.knowledgeScore]++;
    const day = forDate(word.createdAt);
    if (day) {
      added++;
      day.added++;
    }
  }
  return {
    series,
    streak,
    attempts,
    correct,
    added,
    scores,
    accuracy: attempts ? Math.round((correct * 100) / attempts) : null,
    due: dailyReviewWords(words, now).length,
    next: nextReview(words, now),
  };
}
