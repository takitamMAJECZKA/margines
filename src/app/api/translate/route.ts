import { NextResponse } from "next/server";

import { translateText } from "@/lib/translation";
import { translateRequestSchema } from "@/lib/validation";
import { parseProviderRequest } from "@/lib/server/request";

/**
 * Standalone translation endpoint. Keeping it separate from /api/enrich makes
 * the provider replaceable and allows future retry / re-translate actions.
 */
export async function POST(request: Request) {
  const parsed = await parseProviderRequest(request, translateRequestSchema);
  if (!parsed.ok) return parsed.response;

  const { text, sourceLanguage, targetLanguage } = parsed.data;
  const result = await translateText(text, sourceLanguage, targetLanguage);

  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
