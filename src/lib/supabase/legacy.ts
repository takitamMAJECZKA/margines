import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "./database.types";
import type { Dictionary, SetWord, Word, WordSet } from "@/db/types";

type DictionaryRow = Tables<"dictionaries">;
type WordRow = Tables<"words">;
type WordSetRow = Tables<"word_sets">;
type SetWordRow = Tables<"set_words">;

function fromDictionaryRow(row: DictionaryRow): Dictionary {
  return {
    id: row.id,
    name: row.name,
    sourceLanguage: row.source_language as Dictionary["sourceLanguage"],
    targetLanguage: row.target_language as Dictionary["targetLanguage"],
    isNative: row.is_native,
    color: row.color as Dictionary["color"],
    sortOrder: row.sort_order,
    createdAt: Date.parse(row.created_at),
    updatedAt: Date.parse(row.updated_at),
  };
}

function fromWordRow(row: WordRow): Word {
  return {
    id: row.id,
    dictionaryId: row.dictionary_id,
    originalWord: row.original_word,
    normalizedWord: row.normalized_word,
    translation: row.translation,
    exampleSentence: row.example_sentence,
    exampleTranslation: row.example_translation,
    exampleSource: row.example_source,
    exampleSourceUrl: row.example_source_url,
    exampleAttribution: row.example_attribution,
    exampleType: row.example_type as Word["exampleType"],
    reviewCount: row.review_count,
    lastReviewedAt: row.last_reviewed_at,
    lastReviewKnown: row.last_review_known,
    knowledgeScore: row.knowledge_score,
    lastAppearedAt: row.last_appeared_at,
    lastDailyReviewAt: row.knowledge_score > 0 ? row.last_reviewed_at : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fromWordSetRow(row: WordSetRow): WordSet {
  return {
    id: row.id,
    dictionaryId: row.dictionary_id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fromSetWordRow(row: SetWordRow): SetWord {
  return {
    id: `${row.set_id}:${row.word_id}`,
    setId: row.set_id,
    wordId: row.word_id,
    dictionaryId: row.dictionary_id,
    createdAt: row.created_at,
  };
}

export async function legacyCollection(client: SupabaseClient<Database>, owner: string) {
  async function rows<K extends "words" | "dictionaries" | "word_sets" | "set_words">(
    table: K,
  ) {
    const all: Tables<K>[] = [];
    // Legacy writes are revoked by the vault migration. Page by a stable unique key.
    for (;;) {
      const name: "dictionaries" | "words" | "word_sets" | "set_words" = table;
      let query = client
        .from(name as "dictionaries" | "words" | "word_sets" | "set_words")
        .select("*")
        .eq("user_id", owner);
      query =
        table === "set_words" ? query.order("set_id").order("word_id") : query.order("id");
      const { data, error } = await query.range(all.length, all.length + 249);
      if (error || !data) throw new Error("legacy");
      if (!data.length) return all;
      all.push(...(data as unknown as Tables<K>[]));
      if (all.length > 20000) throw new Error("legacy size");
    }
  }
  const [dictionaries, words, sets, links, prefs] = await Promise.all([
    rows("dictionaries"),
    rows("words"),
    rows("word_sets"),
    rows("set_words"),
    client
      .from("user_preferences")
      .select("theme,default_word_input_language")
      .eq("user_id", owner)
      .maybeSingle(),
  ]);
  if (prefs.error) throw new Error("legacy");
  return {
    format: "margines",
    version: 1,
    exportedAt: Date.now(),
    dictionaries: dictionaries.map(fromDictionaryRow),
    words: words.map(fromWordRow),
    sets: sets.map(fromWordSetRow),
    setWords: links.map(fromSetWordRow),
    reviews: [],
    preferences: {
      theme: prefs.data?.theme ?? "system",
      defaultWordInputLanguage: prefs.data?.default_word_input_language ?? "dictionary",
      showStudyExamples: true,
    },
    selectedDictionaryId: null,
  };
}
