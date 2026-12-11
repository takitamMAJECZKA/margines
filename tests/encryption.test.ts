import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./fixtures";
import { makeBackup, MAX_BACKUP_SIZE } from "@/db/backup";
import { decryptBackup, encryptedBackup, inspectFile } from "@/db/encrypted-backup";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";
import { seal, unseal, unlockKey, EncryptionError } from "@/lib/crypto/envelope";

const phrase = "żółć oceany lasy ptaki góry";
const context = { purpose: "sync", owner: "account-1", revision: 1 } as const;

test("authenticated file round trip, randomized salt and nonce, old JSON and invalid credentials", async () => {
  const { english } = await fixture();
  const data = await makeBackup(DEFAULT_USER_PREFERENCES, english.id);
  const a = await encryptedBackup(data, phrase);
  const b = await encryptedBackup(data, phrase);
  assert.notDeepEqual(await a.arrayBuffer(), await b.arrayBuffer());
  assert.equal((await a.text()).includes("dictionaryId"), false);
  assert.equal(await inspectFile(a), null);
  assert.deepEqual(await decryptBackup(a, phrase.normalize("NFD")), data);
  await assert.rejects(decryptBackup(a, phrase + "?"), EncryptionError);
  await assert.rejects(encryptedBackup(data, "short"), EncryptionError);
  assert.deepEqual(await inspectFile(new Blob([JSON.stringify(data)])), data);
  await assert.rejects(inspectFile({ size: MAX_BACKUP_SIZE + 100 } as Blob), /limit/);
});

test("key cannot be exported, authenticated context, envelope, tag, and revision resist substitution", async () => {
  const key = await unlockKey(phrase, context);
  assert.equal(key.key.extractable, false);
  const plain = new TextEncoder().encode("private words");
  const a = await seal(plain, key, context);
  assert.notDeepEqual(a, await seal(plain, key, context));
  assert.deepEqual(await unseal(a, key, context), plain);
  for (const i of [0, 4, 5, 6, 7, 9, 24, 36, a.length - 1]) {
    const broken = a.slice();
    broken[i] ^= 1;
    await assert.rejects(unseal(broken, key, context), EncryptionError);
  }
  await assert.rejects(unseal(a, key, { ...context, owner: "account-2" }), EncryptionError);
  await assert.rejects(unseal(a, key, { ...context, revision: 2 }), EncryptionError);
  await assert.rejects(unseal(a, key, { purpose: "file" }), EncryptionError);
  await assert.rejects(unlockKey(phrase, context, a.slice(0, 20)), EncryptionError);
});
