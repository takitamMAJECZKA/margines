import { NextResponse } from "next/server";

import { checkProviderRequest } from "@/lib/server/request";
import { readBytes } from "@/lib/server/body";
import { firstZodError, speechRequestSchema } from "@/lib/validation";

const GOOGLE_TTS_URL = "https://translate.google.com/translate_tts";

/**
 * Device voices are used first, but Windows only ships voices for the system
 * language and English. When the browser has no voice for the card language,
 * the client streams the phrase through this endpoint so it is read with a
 * native accent instead of the system default one.
 *
 * The request is proxied instead of hitting Google from the browser because
 * Google rejects requests that carry a foreign `Referer` header.
 */
export async function GET(request: Request) {
  const denied = checkProviderRequest(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const parsed = speechRequestSchema.safeParse({
    text: searchParams.get("text") ?? "",
    language: searchParams.get("language") ?? "",
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: firstZodError(parsed.error) },
      { status: 400 },
    );
  }

  const { text, language } = parsed.data;
  const url = `${GOOGLE_TTS_URL}?${new URLSearchParams({
    ie: "UTF-8",
    client: "tw-ob",
    tl: language,
    q: text,
  }).toString()}`;

  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
    const response = await fetch(url, {
      cache: "no-store",
      signal,
      redirect: "error",
    });

    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !contentType.startsWith("audio/")) {
      void response.body?.cancel().catch(() => undefined);
      return NextResponse.json(
        { error: "Nie udało się pobrać wymowy." },
        { status: 502 },
      );
    }

    const audio = await readBytes(response.body, 1024 * 1024, signal);
    const commonHeaders = {
      "Content-Type": "audio/mpeg",
      "Cache-Control": "private, no-store",
      // Mobile Safari probes media with byte ranges. Supporting them avoids
      // some phones refusing to start playback of the proxied file.
      "Accept-Ranges": "bytes",
    };

    const range = request.headers.get("range");
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (match) {
        const suffix = !match[1];
        const start = suffix ? Math.max(0, audio.length - Number(match[2])) : Number(match[1]);
        const requestedEnd = !suffix && match[2]
          ? Number.parseInt(match[2], 10)
          : audio.length - 1;

        if (Number.isFinite(start) && start < audio.length) {
          const end = Math.min(requestedEnd, audio.length - 1);
          if (end >= start) {
            const chunk = audio.subarray(start, end + 1);
            return new NextResponse(chunk, {
              status: 206,
              headers: {
                ...commonHeaders,
                "Content-Length": String(chunk.byteLength),
                "Content-Range": `bytes ${start}-${end}/${audio.length}`,
              },
            });
          }
        }

        return new NextResponse(null, {
          status: 416,
          headers: {
            ...commonHeaders,
            "Content-Range": `bytes */${audio.length}`,
          },
        });
      }
    }

    return new NextResponse(audio, {
      headers: {
        ...commonHeaders,
        "Content-Length": String(audio.byteLength),
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Nie udało się pobrać wymowy." },
      { status: 502 },
    );
  }
}
