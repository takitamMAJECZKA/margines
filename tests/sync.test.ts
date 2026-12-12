import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./fixtures";
import { makeBackup, validateBackup, type Backup } from "@/db/backup";
import { db } from "@/db";
import { openAccount, LocalChange } from "@/db/sync";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";
import { mergeCollections, SyncConflict } from "@/lib/cloud/merge";
import { CloudError } from "@/lib/cloud/client";
import { EncryptionError, seal, unlockKey } from "@/lib/crypto/envelope";
import { appOrigin, parseBody } from "@/lib/cloud/request";
import type { VaultRecord } from "@/lib/cloud/protocol";

async function collection() {
  await fixture();
  return makeBackup(DEFAULT_USER_PREFERENCES, null);
}
test("merge independent edits and reviews without silently resolving text, deletion, or unique-key conflicts", async () => {
  const base = await collection();
  const a = structuredClone(base),
    b = structuredClone(base);
  a.words[0].translation = "pies domowy";
  b.sets[0].name = "Inne";
  const merged = mergeCollections(base, a, b);
  assert.equal(merged.words[0].translation, "pies domowy");
  assert.equal(merged.sets[0].name, "Inne");
  b.words[0].translation = "piesek";
  assert.throws(() => mergeCollections(base, a, b), SyncConflict);
  b.words = [];
  b.setWords = [];
  assert.throws(() => mergeCollections(base, a, b), SyncConflict);
  const c = structuredClone(base),
    d = structuredClone(base);
  c.words.push({ ...c.words[0], id: "copy1", originalWord: "cat" });
  d.words.push({ ...d.words[0], id: "copy2", originalWord: "CAT" });
  assert.throws(() => mergeCollections(base, c, d), SyncConflict);
  const answer = (time: number, id: string, known: boolean) => {
    const data = structuredClone(base);
    const word = data.words[0];
    data.reviews.push({
      id,
      wordId: word.id,
      dictionaryId: word.dictionaryId,
      reviewedAt: time,
      known,
      mode: "daily",
    });
    Object.assign(word, {
      reviewCount: 1,
      lastReviewId: id,
      lastReviewedAt: time,
      lastDailyReviewAt: time,
      lastReviewKnown: known,
      knowledgeScore: known ? 1 : 0,
    });
    return validateBackup(data);
  };
  const reviewed = mergeCollections(base, answer(1, "a", true), answer(2, "b", false));
  assert.equal(reviewed.reviews.length, 2);
  assert.equal(reviewed.words[0].reviewCount, 2);
  assert.equal(reviewed.words[0].knowledgeScore, 0);
  assert.equal(reviewed.words[0].lastReviewId, "b");
});

test("separate local databases, encrypted checkpoint, offline restart, conflict choice and edits during pull", async () => {
  const initial = await collection();
  const owner = "localhost/test";
  const passphrase = "brown oranges elephant test";
  let row: VaultRecord | null = null;
  let race: (() => Promise<void>) | undefined;
  const api = {
    async read(id: string, full: boolean) {
      assert.equal(id, owner);
      if (full && race) await race();
      return row ? { ...row, payload: full ? row.payload : null } : null;
    },
    async write(id: string, expected: number, payload: string) {
      assert.equal(id, owner);
      if ((row?.revision ?? 0) !== expected) throw new CloudError(409);
      row = { revision: expected + 1, payload, updatedAt: "test" };
    },
  };
  const first = await openAccount({ owner, api, passphrase, initial });
  const snapshot = await api.read(owner, true);
  assert.ok(snapshot?.payload);
  const bytes = new Uint8Array(Buffer.from(snapshot.payload, "base64"));
  assert.ok(!new TextDecoder().decode(bytes).includes("pies"));
  const context = { purpose: "sync", owner, revision: 1 } as const;
  const key = await unlockKey(passphrase, context, bytes);
  async function push(data: Backup, expected: number) {
    const cipher = await seal(new TextEncoder().encode(JSON.stringify(data)), key, {
      ...context,
      revision: expected + 1,
    });
    await api.write(owner, expected, Buffer.from(cipher).toString("base64"));
  }
  const id = initial.words[0].id;
  await first.store.words.update(id, { translation: "lokalna" });
  assert.equal((await db.words.get(id))?.translation, "pies");
  await first.lock();
  const { MarginesDatabase } = await import("@/db");
  const locked = new MarginesDatabase(first.store.name);
  assert.equal(await locked.words.count(), 0);
  assert.equal(await locked.dictionaries.count(), 0);
  assert.ok(!JSON.stringify(await locked.meta.toArray()).includes("lokalna"));
  locked.close();
  await assert.rejects(
    openAccount({ owner, api, passphrase: passphrase + "!", offline: true }),
    EncryptionError,
  );
  const session = await openAccount({ owner, api, passphrase, offline: true });
  assert.equal((await session.store.words.get(id))?.translation, "lokalna");
  const remote = structuredClone(initial);
  remote.words[0].translation = "zdalna";
  await push(remote, 1);
  await assert.rejects(session.synchronize(), SyncConflict);
  assert.equal(session.revision, 1);
  await session.synchronize("remote");
  assert.equal((await session.store.words.get(id))?.translation, "zdalna");
  remote.sets[0].name = "Inny";
  await push(remote, 2);
  race = async () => {
    await session.store.words.update(id, { translation: "w trakcie" });
  };
  await assert.rejects(session.synchronize(), LocalChange);
  assert.equal((await session.store.words.get(id))?.translation, "w trakcie");
  race = undefined;
  await session.synchronize();
  assert.equal(session.revision, 4);
  assert.equal((await session.store.sets.toArray())[0].name, "Inny");
  row = snapshot;
  await assert.rejects(session.synchronize(), CloudError);
  await session.store.delete();
});

test("account origin, strict inputs and body cap", async () => {
  const request = (body: string, origin = "https://app.test") =>
    new Request("https://app.test/api/account", {
      method: "POST",
      body,
      headers: { "content-type": "application/json", "x-margines": "1", origin },
    });
  assert.ok(appOrigin(request("{}")));
  assert.equal(appOrigin(request("{}", "https://elsewhere.test")), null);
  assert.equal(appOrigin(request("{}", "http://app.test"), "http://app.test"), null);
  assert.deepEqual(await parseBody(request('{"action":"status"}')), { action: "status" });
  assert.equal(await parseBody(request('{"action":"status","owner":"x"}')), null);
  assert.equal(await parseBody(request("a".repeat(4_200_000))), null);
});
