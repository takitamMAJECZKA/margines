import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "./database.types";

// Auth only runs inside uncached route handlers. No browser SDK reads these cookies.
export async function createClient(config: { url: string; key: string }, secure: boolean) {
  const jar = await cookies();
  return createServerClient<Database>(config.url, config.key, {
    cookieOptions: {
      name: secure ? "__Host-margines" : "margines-dev",
      path: "/",
      httpOnly: true,
      sameSite: "strict",
      secure,
    },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (values) => {
        for (const { name, value, options } of values) {
          jar.set(name, value, {
            ...options,
            path: "/",
            httpOnly: true,
            sameSite: "strict",
            secure,
          });
        }
      },
    },
    global: {
      fetch: (url, init) =>
        fetch(url, {
          ...init,
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        }),
    },
  });
}
