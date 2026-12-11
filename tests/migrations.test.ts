import assert from "node:assert/strict";
import { test } from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const ada = "00000000-0000-4000-8000-000000000001";
const lin = "00000000-0000-4000-8000-000000000002";

test("upgrade legacy rows, enforce private RLS and compare-and-swap revisions under real Postgres roles", async () => {
  const pg = await PGlite.create();
  try {
    await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    grant usage on schema auth to anon, authenticated;
    create table auth.users(id uuid primary key, email text,raw_user_meta_data jsonb);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims',true),'')::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid
    $$;
  `);
    const files = (await readdir("supabase/migrations"))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files) {
      if (file.endsWith("_encrypted_vaults.sql")) {
        await pg.query("insert into auth.users(id,email) values ($1,$2)", [
          ada,
          "ada@example.test",
        ]);
      }
      await pg.exec(await readFile("supabase/migrations/" + file, "utf8"));
    }
    await pg.query("insert into auth.users(id,email) values ($1,$2)", [
      lin,
      "lin@example.test",
    ]);
    const scalar = async (sql: string, params: unknown[] = []) =>
      (await pg.query<{ v: unknown }>("select " + sql + " as v", params)).rows[0].v;
    const login = async (sub: string, anonymous = false) => {
      await pg.exec("reset role; set role authenticated");
      await pg.query("select set_config('request.jwt.claims',$1,false)", [
        JSON.stringify({ sub, email: "a@example.test", is_anonymous: anonymous }),
      ]);
    };
    const payload = Buffer.concat([
      Buffer.from("4d52474e01020101", "hex"),
      Buffer.alloc(86, 7),
    ]).toString("base64");
    const save = (version: number, data = payload) =>
      scalar("public.margines_write($1,$2)", [version, data]);
    await pg.exec("set role anon");
    await assert.rejects(scalar("public.margines_read(true)"), /permission denied/);
    await assert.rejects(save(0), /permission denied/);
    await login(ada);
    assert.equal(await scalar("(select count(*)::int from public.user_preferences)"), 1);
    await assert.rejects(pg.exec("delete from public.user_preferences"), /permission denied/);
    await assert.rejects(save(0, "AAAA"), /check constraint/);
    assert.equal(await save(0), 1);
    assert.equal(await save(0), null);
    assert.equal(await save(1), 2);
    assert.equal(await save(1), null);
    assert.equal(await scalar("public.margines_read(false)->>'payload'"), null);
    assert.equal(await scalar("public.margines_read(true)->>'payload'"), payload);
    const wrapped = Buffer.concat([
      Buffer.from("4d52474e02020101", "hex"),
      Buffer.alloc(112, 3),
    ]).toString("base64");
    assert.equal(await scalar("public.margines_read(false)->>'hasRecovery'"), "false");
    assert.equal(await save(2, wrapped), 3);
    assert.equal(await scalar("public.margines_read(false)->>'hasRecovery'"), "true");
    assert.equal(await save(3, payload), null);
    assert.equal(await save(3, wrapped), 4);
    await login(lin);
    assert.equal(await scalar("public.margines_read(true)"), null);
    assert.equal(await scalar("(select count(*)::int from private.margines_vaults)"), 0);
    assert.equal(await scalar("(select count(*)::int from public.user_preferences)"), 0);
    assert.equal(await save(2), null);
    assert.equal(await save(0), 1);
    await assert.rejects(
      pg.query("update private.margines_vaults set user_id=$1", [ada]),
      /permission denied/,
    );
    await login(ada, true);
    assert.equal(await scalar("public.margines_read(true)"), null);
    assert.equal(await save(2), null);
    await pg.exec("reset role");
    await pg.query("delete from auth.users where id=$1", [ada]);
    assert.equal(await scalar("(select count(*)::int from private.margines_vaults)"), 1);
  } finally {
    await pg.close();
  }
});
