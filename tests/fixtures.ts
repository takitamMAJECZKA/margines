import "fake-indexeddb/auto";
import { db } from "@/db";
import { createInitialDictionaries } from "@/db/dictionaries";
import { createSet } from "@/db/sets";
import { createWord } from "@/db/words";

export const dog = {
  originalWord: "dog",
  translation: "pies",
  exampleSentence: "My dog is here.",
  exampleTranslation: "Mój pies jest tutaj.",
  exampleType: "authentic" as const,
  exampleSource: "Tatoeba",
  exampleSourceUrl: "https://tatoeba.org/en/sentences/show/1",
  exampleAttribution: "Author",
};

export async function fixture() {
  await db.delete();
  await db.open();
  const [english, spanish] = await createInitialDictionaries(["en", "es"]);
  const set = await createSet(english.id, { name: "Dom" });
  const word = await createWord(english.id, dog, [set.id]);
  return { english, spanish, set, word };
}
