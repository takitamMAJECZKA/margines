import { NextResponse } from "next/server";

import { issueFromError } from "@/lib/server/errors";
import { findPolishDefinitions } from "@/lib/wiktionary/polish";
import { definitionRequestSchema } from "@/lib/validation";
import { parseProviderRequest } from "@/lib/server/request";
import type { DefinitionResponse } from "@/types/api";

/**
 * Monolingual Polish lookup for the native dictionary. Polish is never
 * translated into another language, so this endpoint returns definitions
 * instead of a translation.
 */
export async function POST(request: Request) {
  const parsed = await parseProviderRequest(request, definitionRequestSchema);
  if (!parsed.ok) return parsed.response;

  const { word } = parsed.data;

  let payload: DefinitionResponse;

  try {
    const definitions = await findPolishDefinitions(word);
    payload = {
      word,
      definitions,
      error: null,
      fetchedAt: Date.now(),
    };
  } catch (error) {
    payload = {
      word,
      definitions: [],
      error: issueFromError(
        error,
        "Nie udało się pobrać definicji z polskiego Wikisłownika.",
      ),
      fetchedAt: Date.now(),
    };
  }

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}
