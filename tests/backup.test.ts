import assert from "node:assert/strict";
import { test } from "node:test";

import { fixture } from "./fixtures";
import { db } from "@/db";
import {
  BackupError,
  backupBlob,
  makeBackup,
  MAX_BACKUP_SIZE,
  readBackup,
  restoreBackup,
  validateBackup,
} from "@/db/backup";
import { deleteDictionary } from "@/db/dictionaries";
import { isOnboardingComplete } from "@/db/seed";
import { recordReview, updateWord } from "@/db/words";
import { booksForWords } from "@/lib/books";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";

async function setup() {
  const { word, english } = await fixture();
  await updateWord(word.id, {
    ...word,
    passages: [
      { title: "Lektura", location: "s. 33", quote: "Good dog.", meaning: "piesek" },
      { title: "lektura", location: "s. 34", quote: "A dog.", meaning: "" },
    ],
  });
  await recordReview(word.id, true, "daily");
  await db.meta.put({ key: "private-setting", value: "should-not-be-exported" });
  return makeBackup(DEFAULT_USER_PREFERENCES, english.id);
}

test("a real JSON round trip restores memberships, answers and settings with stable IDs", async () => {
  const backup = await setup();
  const file = backupBlob(backup);
  assert.ok(!(await file.text()).includes("should-not-be-exported"));
  const decoded = await readBackup(file);
  await deleteDictionary(backup.selectedDictionaryId!);
  assert.equal(await db.words.count(), 0);
  await restoreBackup(decoded);
  assert.equal(await isOnboardingComplete(), true);
  assert.deepEqual(await db.words.toArray(), decoded.words);
  const books = booksForWords(await db.words.toArray());
  assert.equal(books.length, 1);
  assert.equal(books[0].words.length, 1);
  assert.equal(books[0].words[0].translation, "piesek");
  assert.equal(books[0].words[0].exampleSentence, "Good dog.");
  assert.equal(decoded.words[0].translation, "pies");
  assert.deepEqual(await db.setWords.toArray(), decoded.setWords);
  assert.deepEqual(await db.reviews.toArray(), decoded.reviews);
  const copy = await makeBackup(backup.preferences, backup.selectedDictionaryId);
  assert.deepEqual({ ...copy, exportedAt: backup.exportedAt }, backup);
});

test("reject malformed, oversized, unsupported, duplicate and cross-dictionary backups before writing", async () => {
  const backup = await setup();
  const other = backup.dictionaries.find((item) => item.id !== backup.selectedDictionaryId)!;
  await assert.rejects(readBackup(new Blob(["{"])), BackupError);
  await assert.rejects(readBackup({ size: MAX_BACKUP_SIZE + 1 } as Blob), BackupError);
  for (const data of [
    { ...backup, version: 2 },
    { ...backup, format: "other" },
    { ...backup, dictionaries: [] },
    { ...backup, words: [...backup.words, { ...backup.words[0], id: "another" }] },
    { ...backup, words: [{ ...backup.words[0], knowledgeScore: 6 }] },
    { ...backup, words: [{ ...backup.words[0], exampleSourceUrl: "file:///test" }] },
    { ...backup, sets: [{ ...backup.sets[0], dictionaryId: other.id }] },
    { ...backup, reviews: [{ ...backup.reviews[0], wordId: "unknown" }] },
    { ...backup, setWords: [{ ...backup.setWords[0], id: "incorrect" }] },
    { ...backup, selectedDictionaryId: "missing" },
  ]) {
    await assert.rejects(restoreBackup(data), BackupError);
    assert.deepEqual(await db.words.toArray(), backup.words);
  }
  assert.equal(
    validateBackup({ ...backup, words: [{ ...backup.words[0], normalizedWord: "incorrect" }] })
      .words[0].normalizedWord,
    "dog",
  );
});

test("a failure during replacement rolls back earlier clears and inserts", async () => {
  const backup = await setup();
  const fail = () => {
    throw new Error("simulated write failure");
  };
  db.reviews.hook("creating", fail);
  try {
    await assert.rejects(
      restoreBackup({ ...backup, words: [{ ...backup.words[0], translation: "zmiana" }] }),
      /simulated/,
    );
  } finally {
    db.reviews.hook("creating").unsubscribe(fail);
  }
  assert.deepEqual(await db.words.toArray(), backup.words);
  assert.deepEqual(await db.setWords.toArray(), backup.setWords);
  assert.deepEqual(await db.reviews.toArray(), backup.reviews);
  assert.ok(await db.meta.get("private-setting"));
});
