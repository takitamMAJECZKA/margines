import type { Passage, Word, WordSet } from "@/db/types";
import { normalizeWord } from "@/lib/utils";

export type Book = WordSet & { words: Word[] };

function inContext(word: Word, passage: Passage): Word {
  return {
    ...word,
    translation: passage.meaning || word.translation,
    ...(passage.quote
      ? {
          exampleSentence: passage.quote,
          exampleTranslation: "",
          exampleType: "manual" as const,
          exampleSource: passage.title,
          exampleAnswer: "",
          exampleSourceUrl: "",
          exampleAttribution: passage.location,
        }
      : {}),
  };
}

/**
 * The oldest reference anchors each scope. URLs contain an opaque word id,
 * never the book's title, a quote or a page number. Only one card per word.
 */
export function booksForWords(words: Word[]): Book[] {
  const books = new Map<string, Book>();
  const ordered = words
    .filter((word) => word.passages?.length)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  for (const word of ordered) {
    word.passages?.forEach((passage, index) => {
      const key = normalizeWord(passage.title);
      const book: Book = books.get(key) ?? {
        id: `book:${word.id}:${index}`,
        dictionaryId: word.dictionaryId,
        name: passage.title,
        createdAt: word.createdAt,
        updatedAt: word.updatedAt,
        words: [],
      };
      if (book.words.at(-1)?.id !== word.id) book.words.push(inContext(word, passage));
      books.set(key, book);
    });
  }
  return [...books.values()].sort((a, b) => a.name.localeCompare(b.name, "pl"));
}
