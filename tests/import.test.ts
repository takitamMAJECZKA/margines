import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, previewVocabulary } from "@/lib/vocabulary-import";

test("preview local word lists with headers, BOM, quoted fields and escaped quotes", () => {
  const csv =
    '\ufeffword,meaning,example,translation\r\n"dog","pies, psiak","A ""dog"".","Pies."\r\ncat,kot\r\n';
  const data = previewVocabulary(csv, "auto", true, []);
  assert.deepEqual(data.errors, []);
  assert.equal(data.rows.length, 2);
  assert.equal(data.rows[0].line, 2);
  assert.equal(data.rows[0].draft.translation, "pies, psiak");
  assert.equal(data.rows[0].draft.exampleSentence, 'A "dog".');
  assert.equal(data.rows[1].draft.exampleSentence, "");
});

test("TSV keeps punctuation, normalizes duplicates and preserves distinct accents", () => {
  const data = previewVocabulary(
    "Dog\tpies\rAÑo\trok, lata; okres\rAÑO\trok\rano\tinaczej",
    "auto",
    false,
    ["dog"],
  );
  assert.deepEqual(data.errors, []);
  assert.equal(data.rows.length, 2);
  assert.equal(data.duplicates, 2);
  assert.equal(data.rows[0].draft.translation, "rok, lata; okres");
});

test("report exact bad rows instead of silently shifting columns", () => {
  const data = previewVocabulary(
    'dog;pies\n\ncat;\na;z;;;q\nbird;ptak;;coś\n"open;quote',
    ";",
    false,
    [],
  );
  assert.equal(data.rows.length, 1);
  assert.equal(data.errors.length, 4);
  assert.match(data.errors[0], /Wiersz 3/);
  assert.match(data.errors[3], /Wiersz 6/);
  assert.ok(previewVocabulary("word,meaning", "auto", true, []).errors.length);
});

test("hard limits stop large imports before saving", () => {
  for (const text of [
    "x".repeat(MAX_IMPORT_BYTES + 1),
    "dog;pies\n".repeat(MAX_IMPORT_ROWS + 1),
  ]) {
    const data = previewVocabulary(text, "auto", false, []);
    assert.equal(data.rows.length, 0);
    assert.ok(data.errors.length);
  }
});
