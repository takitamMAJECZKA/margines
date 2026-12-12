import { test } from "node:test";
import assert from "node:assert/strict";
import { dog, fixture } from "./fixtures";
import Dexie from "dexie";
import { db } from "@/db";
import { deleteDictionary } from "@/db/dictionaries";
import {
  createWord,
  deleteWord,
  recordReview,
  restoreWord,
  restoreWordProgress,
} from "@/db/words";
import { dailyReviewWords, difficultWords, dueAt, learningStats } from "@/lib/learning";
import { buildQuizQuestions } from "@/lib/quiz";
import { createStudyState, studyReducer } from "@/components/study/session-reducer";

test("v5 upgrade keeps vocabulary and review totals without creating fictitious events", async () => {
  const { word, english, set } = await fixture();
  await db.delete();
  const old = new Dexie("margines");
  old.version(5).stores({
    dictionaries: "id, name, sourceLanguage, createdAt, sortOrder",
    words:
      "id, dictionaryId, [dictionaryId+normalizedWord], [dictionaryId+createdAt], createdAt",
    meta: "key",
    lookups: "key, createdAt",
    sets: "id, dictionaryId, [dictionaryId+createdAt], createdAt",
    setWords: "id, setId, wordId, dictionaryId, [setId+createdAt], createdAt",
  });
  await old.table("dictionaries").add(english);
  await old.table("sets").add(set);
  await old.table("words").add({
    ...word,
    reviewCount: 9,
    knowledgeScore: 3,
    lastReviewedAt: 12345,
    lastAppearedAt: 98765,
  });
  old.close();
  await db.open();
  const migrated = (await db.words.get(word.id))!;
  assert.equal(migrated.lastDailyReviewAt, 12345);
  assert.equal(migrated.reviewCount, 9);
  assert.equal(await db.reviews.count(), 0);
  assert.deepEqual(await db.sets.get(set.id), set);
});

test("daily answers alone schedule a card, undo removes only the recorded event", async () => {
  const { word } = await fixture();
  const snapshot = await recordReview(word.id, true, "daily");
  assert.ok(snapshot);
  const updated = (await db.words.get(word.id))!;
  const due = dueAt(updated);
  assert.equal(due, updated.lastReviewedAt! + 3 * 3600000);
  assert.deepEqual(dailyReviewWords([updated], due - 1), []);
  assert.equal(dailyReviewWords([updated], due).length, 1);
  const quiz = await recordReview(word.id, false, "quiz");
  assert.ok(quiz);
  assert.equal(dueAt((await db.words.get(word.id))!), due);
  await assert.rejects(restoreWordProgress(word.id, snapshot));
  assert.equal(await db.reviews.count(), 2);
  await restoreWordProgress(word.id, quiz);
  await restoreWordProgress(word.id, snapshot);
  const reverted = (await db.words.get(word.id))!;
  assert.equal(reverted.reviewCount, 0);
  assert.equal(reverted.knowledgeScore, 0);
  assert.equal(dueAt(reverted), 0);
  assert.equal(await db.reviews.count(), 0);
});

test("missed zero-star cards have a cooldown, five-star cards wait 20 days", async () => {
  const { word } = await fixture();
  const card = { ...word, lastDailyReviewAt: 5000 };
  assert.equal(dueAt(card), 605000);
  assert.equal(dueAt({ ...card, knowledgeScore: 5 }), 5000 + 20 * 86400000);
  for (const mode of ["standard", "daily"] as const) {
    const start = createStudyState([word], mode);
    const missed = studyReducer(start, { type: "answer", known: false })!;
    assert.equal(missed.finished, mode === "daily");
    assert.deepEqual(studyReducer(missed, { type: "undo" }), start);
  }
});

test("concurrent answers, duplicate inserts and cascades stay consistent", async () => {
  const { word, english, set } = await fixture();
  await Promise.all([
    recordReview(word.id, false, "standard"),
    recordReview(word.id, true, "daily"),
  ]);
  assert.equal((await db.words.get(word.id))?.reviewCount, 2);
  const deleted = (await deleteWord(word.id))!;
  assert.equal(await db.reviews.count(), 0);
  await restoreWord(deleted.word, deleted.setIds, deleted.reviews);
  assert.equal(await db.reviews.count(), 2);
  assert.equal(await db.setWords.where("setId").equals(set.id).count(), 1);
  const results = await Promise.allSettled(
    ["cat", "Cat"].map((originalWord) => createWord(english.id, { ...dog, originalWord })),
  );
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  await deleteDictionary(english.id);
  assert.equal(await db.reviews.count(), 0);
});

test("calendar dates, streaks and mistakes use real history, never guessed totals", async () => {
  const { word } = await fixture();
  const day = (offset: number) => new Date(2026, 2, 30 + offset, 12).getTime();
  const events = [-8, -2, -1, -1].map((offset, index) => ({
    id: String(index),
    wordId: word.id,
    dictionaryId: word.dictionaryId,
    reviewedAt: day(offset),
    mode: "standard" as const,
    known: index % 2 === 0,
  }));
  const words = [{ ...word, createdAt: day(-1), reviewCount: 55 }];
  const stats = learningStats(words, events, day(0), 7);
  assert.equal(stats.streak, 2);
  assert.equal(stats.accuracy, 33);
  assert.equal(stats.attempts, 3);
  assert.equal(stats.added, 1);
  assert.equal(stats.series[5].count, 2);
  assert.equal(learningStats(words, [], day(0), 7).accuracy, null);
  assert.equal(learningStats(words, events, day(1), 7).streak, 0);
  assert.deepEqual(difficultWords(words, events), words);
  assert.deepEqual(difficultWords(words, []), []);
});

test("AI examples with irregular answers and corpus sentences produce usable quizzes", async () => {
  const { word } = await fixture();
  const go = {
    ...word,
    originalWord: "go",
    exampleSentence: "She went home.",
    exampleAnswer: "went",
    exampleSource: "AI",
  };
  const words = [
    go,
    ...["dog", "cat", "bird"].map((originalWord) => ({
      ...word,
      id: originalWord,
      originalWord,
      exampleSentence: `A ${originalWord}.`,
    })),
  ];
  const questions = buildQuizQuestions(words, words, "en");
  assert.equal(questions.length, 4);
  assert.equal(
    questions.find((question) => question.answer === "went")?.sentence,
    "She _____ home.",
  );
  assert.ok(questions.every(({ options }) => new Set(options).size === 4));
  assert.deepEqual(buildQuizQuestions([go], words.slice(0, 3), "en"), []);
});
