import { z } from "zod";

import { normalizeWord } from "@/lib/utils";
import { dictionaryFormSchema, setFormSchema, wordDraftSchema } from "@/lib/validation";
import { DIFFICULT_SET_ID, RECENT_SET_ID } from "@/lib/study-scope";
import type { UserPreferences } from "@/lib/user-preferences";
import { db as currentDb, type MarginesDatabase } from "./index";
import { ONBOARDING_COMPLETED_KEY } from "./seed";

export const MAX_BACKUP_SIZE = 32 * 1024 * 1024;
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/);
const time = z.int().min(0).max(8_640_000_000_000_000);
const timestamps = { createdAt: time, updatedAt: time };
const dictionary = z
  .strictObject({
    ...dictionaryFormSchema.shape,
    id,
    ...timestamps,
    sortOrder: z.int().nonnegative().optional(),
  })
  .refine(
    (item) => item.targetLanguage === "pl" && item.isNative === (item.sourceLanguage === "pl"),
  );
const word = z.strictObject({
  ...wordDraftSchema.shape,
  id,
  dictionaryId: id,
  ...timestamps,
  normalizedWord: z.string().max(512),
  reviewCount: z.int().nonnegative(),
  knowledgeScore: z.int().min(0).max(5),
  lastReviewId: id.optional(),
  lastReviewKnown: z.boolean().nullable(),
  lastReviewedAt: time.nullable(),
  lastAppearedAt: time.nullable(),
  lastDailyReviewAt: time.nullable().optional(),
});
const set = z.strictObject({
  name: setFormSchema.shape.name.refine((name) => setFormSchema.safeParse({ name }).success),
  id: id.refine((value) => ![RECENT_SET_ID, DIFFICULT_SET_ID].includes(value)),
  dictionaryId: id,
  ...timestamps,
});
const membership = z.strictObject({
  id: z.string().max(193),
  wordId: id,
  setId: id,
  dictionaryId: id,
  createdAt: time,
});
const review = z.strictObject({
  id,
  wordId: id,
  dictionaryId: id,
  reviewedAt: time,
  known: z.boolean(),
  mode: z.enum(["standard", "daily", "quiz", "writing", "listening"]),
});
const backupSchema = z.strictObject({
  format: z.literal("margines"),
  version: z.literal(1),
  exportedAt: time,
  dictionaries: z.array(dictionary),
  words: z.array(word),
  sets: z.array(set),
  setWords: z.array(membership),
  reviews: z.array(review),
  preferences: z.strictObject({
    theme: z.enum(["light", "dark", "system"]),
    defaultWordInputLanguage: z.enum(["polish", "dictionary"]),
    showStudyExamples: z.boolean(),
  }),
  selectedDictionaryId: id.nullable(),
});

export type Backup = z.infer<typeof backupSchema>;
export class BackupError extends Error {}

function requireValid(value: unknown): asserts value {
  if (!value) {
    throw new BackupError(
      "Kopia zawiera duplikaty lub niespójne powiązania. Wybierz inny plik.",
    );
  }
}

function indexById<T extends { id: string }>(items: T[]) {
  const index = new Map(items.map((item) => [item.id, item]));
  requireValid(index.size === items.length);
  return index;
}

function unique<T>(items: T[], key: (item: T) => string) {
  requireValid(new Set(items.map(key)).size === items.length);
}

export function validateBackup(input: unknown, allowEmpty = false): Backup {
  const result = backupSchema.safeParse(input);
  if (!result.success) {
    throw new BackupError("Nieprawidłowy plik lub nieobsługiwana wersja kopii Marginesu.");
  }
  const data = result.data;
  if (!allowEmpty && !data.dictionaries.length)
    throw new BackupError("Brak słowników do zapisania.");
  const dictionaries = indexById(data.dictionaries);
  const words = indexById(data.words);
  const sets = indexById(data.sets);
  const reviews = indexById(data.reviews);
  indexById(data.setWords);
  requireValid(
    data.selectedDictionaryId === null || dictionaries.has(data.selectedDictionaryId),
  );
  unique(data.dictionaries, (item) => normalizeWord(item.name));
  unique(data.dictionaries, (item) => item.sourceLanguage);
  unique(data.sets, (item) => `${item.dictionaryId}:${normalizeWord(item.name)}`);
  unique(data.words, (item) => `${item.dictionaryId}:${normalizeWord(item.originalWord)}`);
  for (const item of data.sets) requireValid(dictionaries.has(item.dictionaryId));
  for (const link of data.setWords) {
    requireValid(
      link.id === `${link.setId}:${link.wordId}` &&
        sets.get(link.setId)?.dictionaryId === link.dictionaryId &&
        words.get(link.wordId)?.dictionaryId === link.dictionaryId,
    );
  }
  const counts = new Map<string, number>();
  for (const event of data.reviews) {
    requireValid(words.get(event.wordId)?.dictionaryId === event.dictionaryId);
    counts.set(event.wordId, (counts.get(event.wordId) ?? 0) + 1);
  }
  for (const item of data.words) {
    requireValid(dictionaries.has(item.dictionaryId));
    item.normalizedWord = normalizeWord(item.originalWord);
    const count = counts.get(item.id) ?? 0;
    requireValid(count <= item.reviewCount);
    if (item.lastReviewId || count) {
      const latest = reviews.get(item.lastReviewId ?? "");
      requireValid(
        latest?.wordId === item.id &&
          latest.reviewedAt === item.lastReviewedAt &&
          latest.known === item.lastReviewKnown,
      );
    }
  }
  return data;
}

export async function makeBackup(
  preferences: UserPreferences,
  selectedDictionaryId: string | null,
  db: MarginesDatabase = currentDb,
  allowEmpty = false,
) {
  const snapshot = await db.transaction(
    "r",
    [db.dictionaries, db.words, db.sets, db.setWords, db.reviews],
    async () => ({
      dictionaries: await db.dictionaries.toArray(),
      words: await db.words.toArray(),
      sets: await db.sets.toArray(),
      setWords: await db.setWords.toArray(),
      reviews: await db.reviews.toArray(),
    }),
  );
  return validateBackup(
    {
      format: "margines",
      version: 1,
      exportedAt: Date.now(),
      ...snapshot,
      preferences,
      selectedDictionaryId: snapshot.dictionaries.some(
        (item) => item.id === selectedDictionaryId,
      )
        ? selectedDictionaryId
        : null,
    },
    allowEmpty,
  );
}

function checkSize(size: number) {
  if (size > MAX_BACKUP_SIZE) throw new BackupError("Plik przekracza limit 32 MB.");
}

export function backupBlob(data: Backup) {
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  checkSize(blob.size);
  return blob;
}

export async function readBackup(file: Blob) {
  checkSize(file.size);
  const text = await file.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError(
      "Nie można odczytać pliku JSON. Wybierz kopię zapisaną w Marginesie.",
    );
  }
  return validateBackup(data);
}

/** Validate again at the write boundary. Any failed write aborts the whole replacement. */
export async function restoreBackup(input: unknown): Promise<Backup> {
  const db = currentDb;
  const data = validateBackup(input);
  await db.transaction("rw", db.tables, async () => {
    const checkpoint = await db.meta.get(CHECKPOINT);
    await replaceCollection(db, data);
    if (checkpoint) await db.meta.put(checkpoint);
  });
  return data;
}

export const PRIVATE_RECORDS = "protected-records-v1";
export const CHECKPOINT = "encrypted-checkpoint-v1";

// Caller supplies a read/write transaction covering all stores.
export async function replaceCollection(db: MarginesDatabase, data: Backup) {
  await Promise.all(db.tables.map((table) => table.clear()));
  if (db.name.startsWith("margines-account:")) await db.meta.put({key:PRIVATE_RECORDS,value:1});
  await db.dictionaries.bulkAdd(data.dictionaries);
  await db.words.bulkAdd(data.words);
  await db.sets.bulkAdd(data.sets);
  await db.setWords.bulkAdd(data.setWords);
  await db.reviews.bulkAdd(data.reviews);
  if (data.dictionaries.length)
    await db.meta.put({ key: ONBOARDING_COMPLETED_KEY, value: Date.now() });
}
