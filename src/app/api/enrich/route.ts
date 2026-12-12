import { NextResponse } from "next/server";

import { isAiExampleConfigured } from "@/lib/ai/example";
import { translateText } from "@/lib/translation";
import { lookupRequestSchema } from "@/lib/validation";
import { parseProviderRequest } from "@/lib/server/request";
import type { EnrichResponse } from "@/types/api";

/**
 * Translation only. Example sentences are fetched by /api/examples in
 * parallel on the client so Tatoeba latency cannot delay the preview.
 */
export async function POST(request: Request) {
  const parsed = await parseProviderRequest(request, lookupRequestSchema);
  if (!parsed.ok) return parsed.response;

  const { word, sourceLanguage, targetLanguage } = parsed.data;

  const translation = await translateText(word, sourceLanguage, targetLanguage);

  const payload: EnrichResponse = {
    word,
    translation,
    examples: [],
    examplesError: null,
    aiAvailable: isAiExampleConfigured(),
    fetchedAt: Date.now(),
  };

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}
