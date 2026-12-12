import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./fixtures";
import { MarginesDatabase } from "@/db";
import { CHECKPOINT, makeBackup, replaceCollection, PRIVATE_RECORDS } from "@/db/backup";
import { openAccount } from "@/db/sync";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";
import type { VaultRecord } from "@/lib/cloud/protocol";
import { newRecoveryKey } from "@/lib/crypto/recovery";
import { EncryptionError } from "@/lib/crypto/envelope";

async function start() {
  const { word, english } = await fixture();
  const owner = crypto.randomUUID();
  const passphrase = "fictional private test collection";
  const initial = await makeBackup(DEFAULT_USER_PREFERENCES, null);
  let row: VaultRecord | null = null;
  const api = {
    async read() {
      return row;
    },
    async write(_id: string, revision: number, payload: string) {
      row = { payload, revision: revision + 1, updatedAt: "now" };
    },
  };
  const options = { owner, passphrase, api };
  const session = await openAccount({ ...options, initial });
  return { options, session, word, english, initial };
}

test("unlocked stores only persist sealed rows, including indexes, changes and lookup data", async () => {
  const { options, session, word, english } = await start();
  const active = session.store;
  const raw = new MarginesDatabase(active.name);
  const tag = active.indexToken("word", word.normalizedWord);
  assert.notEqual(tag, word.normalizedWord);
  assert.equal(
    (
      await active.words
        .where("[dictionaryId+normalizedWord]")
        .equals([english.id, tag])
        .first()
    )?.translation,
    "pies",
  );
  const first = await raw.words.get(word.id);
  assert.ok(first && !("originalWord" in first));
  await active.words.update(word.id, {
    translation: "tajne znaczenie",
    passages: [{ title: "prywatny tytuł", quote: "", location: "", meaning: "" }],
  });
  const second = await raw.words.get(word.id);
  assert.notDeepEqual(first, second);
  assert.equal((await active.words.bulkGet([word.id]))[0]?.translation, "tajne znaczenie");
  assert.equal(
    (await active.words.where("dictionaryId").equals(english.id).reverse().toArray())[0]
      ?.passages?.[0].title,
    "prywatny tytuł",
  );
  await active.lookups.put({
    key: active.indexToken("lookup", "prywatny klucz"),
    dictionaryId: english.id,
    createdAt: Date.now(),
    payload: { text: "tajna odpowiedź" } as never,
  });
  const records = JSON.stringify(
    await Promise.all(raw.tables.map((t) => t.toArray())),
    (_, v) => (v instanceof Uint8Array ? "<binary>" : v),
  );
  for (const value of [
    "tajne znaczenie",
    "prywatny tytuł",
    "prywatny klucz",
    "tajna odpowiedź",
    '"dog"',
    "translation",
    "exampleSentence",
    '"Dom"',
  ])
    assert.ok(!records.includes(value), value);
  // Simulate process loss before the sync timer or the lock button runs.
  active.close();
  const recovered = await openAccount({ ...options, offline: true });
  assert.equal((await recovered.store.words.get(word.id))?.translation, "tajne znaczenie");
  await raw.words.update(word.id, { dictionaryId: "changed" });
  await assert.rejects(recovered.store.words.get(word.id), EncryptionError);
  raw.close();
  await recovered.store.delete();
});

test("upgrade v1 with a verified passphrase while preserving unsynced edits and recovery on later revisions", async () => {
  const { options, session, word } = await start();
  await session.store.words.update(word.id, { translation: "pending" });
  await session.lock();
  const recovery = newRecoveryKey();
  await assert.rejects(
    openAccount({
      ...options,
      passphrase: { phrase: options.passphrase + "!", enroll: recovery },
    }),
    EncryptionError,
  );
  assert.equal((await options.api.read())?.revision, 1);
  const enrolled = await openAccount({
    ...options,
    passphrase: { phrase: options.passphrase, enroll: recovery },
  });
  assert.equal(enrolled.revision, 2);
  assert.equal((await enrolled.store.words.get(word.id))?.translation, "pending");
  await enrolled.synchronize();
  assert.equal(enrolled.revision, 3);
  await enrolled.lock();
  const restored = await openAccount({ ...options, passphrase: { recovery }, offline: true });
  assert.equal((await restored.store.words.get(word.id))?.translation, "pending");
  await restored.store.delete();
});

test("plaintext records left by the old client migrate without losing unsynced edits", async () => {
  const { session, initial, options, word } = await start();
  const name = session.store.name;
  session.store.close();
  const legacy = new MarginesDatabase(name);
  const checkpoint = (await legacy.meta.get(CHECKPOINT))!;
  initial.words[0].translation = "jeszcze niewysłane";
  await legacy.transaction("rw", legacy.tables, async () => {
    await replaceCollection(legacy, initial);
    await legacy.meta.put(checkpoint);
    await legacy.meta.delete(PRIVATE_RECORDS);
  });
  const recovered = await openAccount({ ...options, offline: true });
  assert.equal((await recovered.store.words.get(word.id))?.translation, "jeszcze niewysłane");
  assert.equal((await legacy.words.get(word.id))?.translation, undefined);
  assert.ok(await legacy.meta.get(PRIVATE_RECORDS));
  legacy.close();
  await recovered.store.delete();
});
