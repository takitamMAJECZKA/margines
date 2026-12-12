import { NextResponse } from "next/server";

import { generateAiExample, isAiExampleConfigured } from "@/lib/ai/example";
import { issueFromError } from "@/lib/server/errors";
import { aiExampleRequestSchema } from "@/lib/validation";
import { parseProviderRequest } from "@/lib/server/request";
import type { AiExampleResponse } from "@/types/api";

export async function POST(request: Request) {
  const parsed = await parseProviderRequest(request, aiExampleRequestSchema);
  if (!parsed.ok) return parsed.response;

  if (!isAiExampleConfigured()) {
    return NextResponse.json(
      {
        error: "Generator przykładów AI nie jest skonfigurowany.",
        code: "NOT_CONFIGURED",
      },
      { status: 503 },
    );
  }

  try {
    const example = await generateAiExample(
      parsed.data.word,
      parsed.data.sourceLanguage,
    );
    const payload: AiExampleResponse = { example };

    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const issue = issueFromError(error, "Nie udało się wygenerować przykładu AI.");
    return NextResponse.json(
      { error: issue.message, code: issue.code },
      { status: 502 },
    );
  }
}
