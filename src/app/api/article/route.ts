import { NextResponse } from "next/server";

import { issueFromError } from "@/lib/server/errors";
import { findArticle } from "@/lib/wiktionary/article";
import { articleRequestSchema } from "@/lib/validation";
import { parseProviderRequest } from "@/lib/server/request";
import type { ArticleResponse } from "@/types/api";

/**
 * Foreign nouns get their German/Spanish article from Wiktionary. The word
 * itself is translated separately, so a slow article lookup never blocks the
 * translation request.
 */
export async function POST(request: Request) {
  const parsed = await parseProviderRequest(request, articleRequestSchema);
  if (!parsed.ok) return parsed.response;

  const { word, sourceLanguage } = parsed.data;

  let payload: ArticleResponse;

  try {
    const result = await findArticle(word, sourceLanguage);
    payload = {
      word: result.word,
      baseWord: word,
      article: result.article,
      applied: result.applied,
      error: null,
      fetchedAt: Date.now(),
    };
  } catch (error) {
    payload = {
      word,
      baseWord: word,
      article: null,
      applied: false,
      error: issueFromError(
        error,
        "Nie udało się sprawdzić rodzajnika w Wikisłowniku.",
      ),
      fetchedAt: Date.now(),
    };
  }

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}
