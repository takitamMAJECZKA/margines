import { getSupabaseConfig } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { legacyCollection } from "@/lib/supabase/legacy";
import { appOrigin, parseBody } from "@/lib/cloud/request";
import { vaultRecord } from "@/lib/cloud/protocol";

const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Cross-Origin-Resource-Policy": "same-origin",
  Vary: "Cookie, Origin",
};
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}
function error(status: number) {
  return reply({ ok: false }, status);
}

// Supplemental process-wide circuit breaker. Supabase enforces OTP issuance and verification limits.
let windowStart = 0;
let authRequests = 0;
function allowAuth() {
  if (Date.now() - windowStart >= 60000) {
    windowStart = Date.now();
    authRequests = 0;
  }
  return ++authRequests <= 60;
}

export async function POST(request: Request) {
  const origin = appOrigin(request, process.env.MARGINES_APP_ORIGIN);
  if (!origin) return error(403);
  const config = getSupabaseConfig();
  if (!config) return error(503);
  const input = await parseBody(request);
  if (!input) return error(400);
  try {
    const client = await createClient(config, origin.protocol === "https:");
    if (
      input.action === "link" ||
      input.action === "verify" ||
      input.action === "exchange"
    ) {
      if (!allowAuth()) return error(429);
      if (input.action === "link") {
        const { error: problem } = await client.auth.signInWithOtp({
          email: input.email,
          options: { shouldCreateUser: true, emailRedirectTo: origin.origin },
        });
        if (problem?.code === "email_address_not_authorized")
          return reply({ ok: false }, 422);
        if (problem?.status === 429) return error(429);
        if (problem && (!problem.status || problem.status >= 500)) return error(502);
        if (problem) return error(400);
        return reply({ ok: true });
      }
      if (input.action === "exchange") {
        const { error: problem } = await client.auth.exchangeCodeForSession(input.code);
        if (problem?.status === 429) return error(429);
        if (problem && (!problem.status || problem.status >= 500)) return error(502);
        return problem ? error(400) : reply({ ok: true });
      }
      const { data, error: problem } = await client.auth.verifyOtp({
        type: "email",
        email: input.email,
        token: input.token,
      });
      if (problem?.status === 429) return error(429);
      if (problem || !data.session) return error(400);
      return reply({ ok: true });
    }
    if (input.action === "logout") {
      const { error: problem } = await client.auth.signOut({ scope: "local" });
      return problem ? error(502) : reply({ ok: true });
    }
    const {
      data: { user },
      error: authError,
    } = await client.auth.getUser();
    if (authError && (authError.status ?? 0) >= 500) return error(502);
    if (!user?.email || !user.email_confirmed_at || user.is_anonymous || authError)
      return error(401);
    const owner = config.project + "/" + user.id;
    if (input.action !== "status" && input.owner !== owner) return error(403);
    if (input.action === "write") {
      const { data, error: problem } = await client.rpc("margines_write", {
        expected_revision: input.expected,
        payload: input.payload,
      });
      if (problem) return error(502);
      if (data === null) return error(409);
      return reply({ revision: data });
    }
    const { data, error: problem } = await client.rpc("margines_read", {
      include_payload: input.action === "read" && input.full,
    });
    if (problem) return error(502);
    const vault = vaultRecord.nullable().parse(data);
    if (input.action === "read") return reply(vault);
    if (input.action === "legacy") {
      if (vault) return error(409);
      const collection = await legacyCollection(client, user.id);
      if (Buffer.byteLength(JSON.stringify(collection)) > 3 * 1024 * 1024) return error(413);
      return reply(collection);
    }
    let legacy = false;
    if (!vault) {
      const { data: rows, error: problem } = await client
        .from("dictionaries")
        .select("id")
        .eq("user_id", user.id)
        .limit(1);
      if (problem) return error(502);
      legacy = !!rows.length;
    }
    return reply({ owner, email: user.email, vault, legacy });
  } catch {
    // No upstream messages, cookies, OTPs, or collection bodies in logs or responses.
    return error(502);
  }
}
