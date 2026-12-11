import { normalizeWord } from "@/lib/utils";
import { MAX_IMPORT_ROWS, type ImportRow } from "@/lib/vocabulary-import";
import { ValidationError } from "./errors";
import { db } from "./index";
import { createWord } from "./words";

export async function importVocabulary(
  dictionaryId: string,
  rows: ImportRow[],
  setId: string,
) {
  if (rows.length === 0 || rows.length > MAX_IMPORT_ROWS) {
    throw new ValidationError("Sprawdź liczbę wierszy.");
  }
  return db.transaction("rw", db.dictionaries, db.words, db.sets, db.setWords, async () => {
    if (!(await db.dictionaries.get(dictionaryId))) {
      throw new ValidationError("Słownik już nie istnieje.");
    }
    if (setId && (await db.sets.get(setId))?.dictionaryId !== dictionaryId) {
      throw new ValidationError("Wybrany zestaw jest niedostępny.");
    }
    // A second tab may have added words since the preview was generated.
    const existing = await db.words.where("dictionaryId").equals(dictionaryId).toArray();
    const seen = new Set(existing.map((word) => word.normalizedWord));
    let added = 0;
    for (const { draft } of rows) {
      const key = normalizeWord(draft.originalWord);
      if (seen.has(key)) continue;
      await createWord(dictionaryId, draft, setId ? [setId] : []);
      seen.add(key);
      added++;
    }
    return added;
  });
}
