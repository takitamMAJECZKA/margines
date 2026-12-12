import { firstZodError, wordDraftSchema, type WordDraftValues } from "@/lib/validation";
import { normalizeWord } from "@/lib/utils";

import { DuplicateWordError, ValidationError } from "./errors";
import { db } from "./index";
import { replaceWordSets } from "./sets";
import type { Review, ReviewMode, Word } from "./types";
import type { AuthenticExample } from "@/types/api";

function createId(): string {
  return crypto.randomUUID();
}

function validate(draft: WordDraftValues): WordDraftValues {
  const result = wordDraftSchema.safeParse(draft);
  if (!result.success) {
    throw new ValidationError(firstZodError(result.error));
  }
  return result.data;
}

function sanitizeExample(draft: WordDraftValues): WordDraftValues {
  const hasExample = draft.exampleSentence.length > 0;

  if (!hasExample) {
    return {
      ...draft,
      exampleSentence: "",
      exampleTranslation: "",
      exampleAnswer: "",
      exampleSource: "",
      exampleSourceUrl: "",
      exampleAttribution: "",
      exampleType: "manual",
    };
  }

  if (draft.exampleType === "manual") {
    return {
      ...draft,
      exampleAnswer: "",
      exampleSource: "",
      exampleSourceUrl: "",
      exampleAttribution: "",
    };
  }

  return { ...draft, exampleAnswer: draft.exampleAnswer ?? "" };
}

async function assertUniqueWord(
  dictionaryId: string,
  normalized: string,
  exceptId?: string,
): Promise<void> {
  const duplicate = await db.words
    .where("[dictionaryId+normalizedWord]")
    .equals([dictionaryId, db.indexToken("word",normalized)])
    .first();

  if (duplicate && duplicate.id !== exceptId) {
    throw new DuplicateWordError();
  }
}

export async function listWords(dictionaryId: string): Promise<Word[]> {
  return db.words
    .where("[dictionaryId+createdAt]")
    .between([dictionaryId, 0], [dictionaryId, Number.MAX_SAFE_INTEGER])
    .reverse()
    .toArray();
}

export async function countWords(dictionaryId: string): Promise<number> {
  return db.words.where("dictionaryId").equals(dictionaryId).count();
}

export async function findWordByText(
  dictionaryId: string,
  originalWord: string,
): Promise<Word | undefined> {
  return db.words
    .where("[dictionaryId+normalizedWord]")
    .equals([dictionaryId, db.indexToken("word",normalizeWord(originalWord))])
    .first();
}

export async function createWord(
  dictionaryId: string,
  rawDraft: WordDraftValues,
  setIds: string[] = [],
): Promise<Word> {
  const draft = sanitizeExample(validate(rawDraft));
  const normalized = normalizeWord(draft.originalWord);

  const now = Date.now();
  const word: Word = {
    ...draft,
    id: createId(),
    dictionaryId,
    normalizedWord: normalized,
    reviewCount: 0,
    lastReviewedAt: null,
    lastReviewKnown: null,
    knowledgeScore: 0,
    lastAppearedAt: null,
    lastDailyReviewAt: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db.transaction("rw", db.dictionaries, db.words, db.setWords, db.sets, async () => {
      if (!(await db.dictionaries.get(dictionaryId))) {
        throw new ValidationError("Nie znaleziono słownika.");
      }
      await assertUniqueWord(dictionaryId, normalized);
      await db.words.add(word);
      await replaceWordSets(word.id, dictionaryId, setIds, now);
    });
  } catch (error) {
    if (error instanceof Error && error.name === "ConstraintError") {
      throw new DuplicateWordError();
    }
    throw error;
  }

  return word;
}

export async function updateWord(
  id: string,
  rawDraft: WordDraftValues,
  setIds?: string[],
): Promise<Word> {
  const draft = sanitizeExample(validate(rawDraft));
  return db.transaction("rw", db.words, db.setWords, db.sets, async () => {
    const existing = await db.words.get(id);
    if (!existing) throw new ValidationError("Nie znaleziono słowa.");
    const normalizedWord = normalizeWord(draft.originalWord);
    await assertUniqueWord(existing.dictionaryId, normalizedWord, id);
    const updated = { ...existing, ...draft, normalizedWord, updatedAt: Date.now() };
    await db.words.put(updated);
    if (setIds) {
      await replaceWordSets(id, existing.dictionaryId, setIds, updated.updatedAt);
    }
    return updated;
  });
}

/** Add an asynchronously found example without replacing user edits. */
export async function attachExampleIfEmpty(
  id: string,
  example: AuthenticExample,
): Promise<void> {
  await db.transaction("rw", db.words, async () => {
    const existing = await db.words.get(id);
    if (!existing || existing.exampleSentence) return;

    await db.words.update(id, {
      exampleSentence: example.text,
      exampleTranslation: example.translation,
      exampleAnswer: example.answer?.trim() ?? "",
      exampleSource: example.source,
      exampleSourceUrl: example.sourceUrl,
      exampleAttribution: example.attribution,
      exampleType: example.source === "AI" ? "ai" : "authentic",
      updatedAt: Date.now(),
    });
  });
}

export async function deleteWord(id: string) {
  return db.transaction("rw", db.words, db.setWords, db.reviews, async () => {
    const word = await db.words.get(id);
    if (!word) return;
    const setIds = (await db.setWords.where("wordId").equals(id).toArray()).map((link) => link.setId);
    const reviews = await db.reviews.where("wordId").equals(id).toArray();
    await db.reviews.where("wordId").equals(id).delete();
    await db.setWords.where("wordId").equals(id).delete();
    await db.words.delete(id);
    return { word, setIds, reviews };
  });
}

/**
 * Restores a word removed by a swipe, including its set memberships. The
 * original record is reused so the word keeps its id, review history and
 * creation date.
 */
export async function restoreWord(
  word: Word,
  setIds: string[] = [],
  reviews: Review[] = [],
): Promise<void> {
  try {
    await db.transaction(
      "rw",
      db.words,
      db.setWords,
      db.sets,
      db.reviews,
      db.dictionaries,
      async () => {
        if (!(await db.dictionaries.get(word.dictionaryId))) {
          throw new ValidationError("Nie znaleziono słownika.");
        }
        await assertUniqueWord(word.dictionaryId, word.normalizedWord, word.id);
        await db.words.add(word);
        await db.reviews.bulkAdd(reviews);
        await replaceWordSets(
          word.id,
          word.dictionaryId,
          setIds,
          word.updatedAt,
        );
      },
    );
  } catch (error) {
    if (error instanceof Error && error.name === "ConstraintError") {
      throw new DuplicateWordError();
    }
    throw error;
  }
}

/** Review metadata needed to restore a word after an accidental swipe. */
export interface WordProgress {
  eventId: string;
  lastReviewId?: string;
  lastDailyReviewAt?: number | null;
  reviewCount: number;
  lastReviewedAt: number | null;
  lastReviewKnown: boolean | null;
  knowledgeScore: number;
}

function readProgress(word: Word, eventId: string): WordProgress {
  return {
    eventId,
    lastReviewId: word.lastReviewId,
    lastDailyReviewAt: word.lastDailyReviewAt,
    reviewCount: word.reviewCount ?? 0,
    lastReviewedAt: word.lastReviewedAt ?? null,
    lastReviewKnown: word.lastReviewKnown ?? null,
    knowledgeScore: word.knowledgeScore ?? 0,
  };
}

/**
 * Saves an answer and returns the progress values from just before it, so an
 * undone swipe can put the word back exactly where it was.
 */
export async function recordReview(
  id: string,
  known: boolean,
  mode: ReviewMode,
): Promise<WordProgress | null> {
  return db.transaction("rw", db.words, db.reviews, async () => {
    const word = await db.words.get(id);
    if (!word) return null;
    const previous = readProgress(word, createId());
    const now = Date.now();
    await db.reviews.add({
      id: previous.eventId, wordId: id, dictionaryId: word.dictionaryId,
      reviewedAt: now, mode, known,
    });
    await db.words.update(id, {
      lastReviewId: previous.eventId,
      reviewCount: previous.reviewCount + 1,
      lastReviewedAt: now,
      lastReviewKnown: known,
      ...(mode === "daily" ? {
        knowledgeScore: Math.max(0, Math.min(5, previous.knowledgeScore + (known ? 1 : -1))),
        lastDailyReviewAt: now,
      } : {}),
      updatedAt: now,
    });
    return previous;
  });
}

/** Reverts a review saved by {@link recordReview}. */
export async function restoreWordProgress(
  id: string,
  progress: WordProgress,
): Promise<void> {
  const { eventId, ...previous } = progress;
  await db.transaction("rw", db.words, db.reviews, async () => {
    const word = await db.words.get(id);
    if (word?.lastReviewId !== eventId) {
      throw new ValidationError("Słowo zmieniło się w innej sesji.");
    }
    await db.reviews.delete(eventId);
    await db.words.update(id, { ...previous, updatedAt: Date.now() });
  });
}
