// Loopback-only Auth and PostgREST contract fixture. No project credentials.
import { createServer } from "node:http";
const user = {
  id: "65ad424f-5218-4334-a5ce-74280598daaf",
  aud: "authenticated",
  role: "authenticated",
  email: "reader@example.test",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  app_metadata: { provider: "email" },
  user_metadata: {},
  is_anonymous: false,
};
let vault = null;
const server = createServer(async (req, res) => {
  function send(body, status = 200) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const url = new URL(req.url, "http://127.0.0.1:3481");
  if (url.pathname === "/ready") return send({ ok: true });
  if (req.headers.apikey !== "sb_publishable_loopbackFixture") return send({}, 403);
  const input = raw ? JSON.parse(raw) : {};
  if (url.pathname === "/auth/v1/otp" && input.email === user.email) return send({});
  if (url.pathname === "/auth/v1/verify") {
    if (input.email !== user.email || input.token !== "12345678" || input.type !== "email") {
      return send({ message: "Invalid token" }, 400);
    }
    return send({
      access_token: "fixture-access",
      refresh_token: "fixture-refresh",
      token_type: "bearer",
      expires_in: 3600,
      user,
    });
  }
  if (req.headers.authorization !== "Bearer fixture-access")
    return send({ message: "Unauthenticated" }, 401);
  if (url.pathname === "/auth/v1/user") return send(user);
  if (url.pathname === "/auth/v1/logout") return send({});
  if (url.pathname === "/rest/v1/dictionaries") return send([]);
  if (url.pathname === "/rest/v1/rpc/margines_read") {
    return send(
      vault ? { ...vault, payload: input.include_payload ? vault.payload : null } : null,
    );
  }
  if (url.pathname === "/rest/v1/rpc/margines_write") {
    if ((vault?.revision ?? 0) !== input.expected_revision) return send(null);
    const bytes = Buffer.from(input.payload, "base64");
    if (
      !["4d52474e01020101", "4d52474e02020101"].includes(
        bytes.subarray(0, 8).toString("hex"),
      ) ||
      bytes.includes("dictionaries")
    )
      return send({}, 400);
    vault = {
      revision: input.expected_revision + 1,
      updatedAt: new Date().toISOString(),
      payload: input.payload,
      hasRecovery: bytes[4] === 2,
    };
    return send(vault.revision);
  }
  return send({}, 404);
});
server.listen(3481, "127.0.0.1");
