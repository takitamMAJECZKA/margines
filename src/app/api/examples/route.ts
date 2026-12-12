import { NextResponse } from "next/server";

import { issueFromError } from "@/lib/server/errors";
import { findExamples } from "@/lib/examples";
import { examplesRequestSchema } from "@/lib/validation";
import { parseProviderRequest } from "@/lib/server/request";
import type { ExamplesResponse } from "@/types/api";

/**
 * Example sentences live in their own endpoint so a slow Tatoeba response
 * never blocks the translation shown in the add-word dialog. Tatoeba hits get
 * a DeepL translation when needed; when the corpus is empty, the endpoint
 * returns a labelled Gemma-generated sentence instead.
 */
export async function POST(request: Request) {
  const parsed = await parseProviderRequest(request, examplesRequestSchema);
  if (!parsed.ok) return parsed.response;

  const { word, sourceLanguage, excludeIds = [] } = parsed.data;

  let payload: ExamplesResponse;

  try {
    const result = await findExamples(word, sourceLanguage, excludeIds);
    payload = {
      examples: result.examples,
      examplesError: result.error,
      fetchedAt: Date.now(),
    };
  } catch (error) {
    payload = {
      examples: [],
      examplesError: issueFromError(
        error,
        "Nie udało się pobrać przykładów z Tatoeba.",
      ),
      fetchedAt: Date.now(),
    };
  }

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}
