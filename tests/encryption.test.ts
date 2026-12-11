import assert from "node:assert/strict";
import { test } from "node:test";
import { fixture } from "./fixtures";
import { makeBackup, MAX_BACKUP_SIZE } from "@/db/backup";
import { decryptBackup, encryptedBackup, inspectFile } from "@/db/encrypted-backup";
import { DEFAULT_USER_PREFERENCES } from "@/lib/user-preferences";
import { newRecoveryKey } from "@/lib/crypto/recovery";
import { OVERHEAD, seal, unseal, unlockKey, EncryptionError } from "@/lib/crypto/envelope";

// Generated independently with Python cryptography.hazmat Argon2id and AESGCM.
// Fixed salt 00..0f and IV 10..1b are used only for this known-answer test.
test("v1 envelope opens an independent reference vector", async () => {
  const data = new Uint8Array(
    Buffer.from(
      "TVJHTgEBAQEAAQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRob30cDfSnPyUz0iJB2dWKTO85eky1aLW2PzAZjHZ26YPEFcHI2XSzvFK8=",
      "base64",
    ),
  );
  const file = { purpose: "file" } as const;
  const key = await unlockKey("correct test phrase 2026", file, data);
  assert.equal(
    new TextDecoder().decode(await unseal(data, key, file)),
    "margines v1 compatibility",
  );
});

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
  await assert.rejects(inspectFile({ size: MAX_BACKUP_SIZE + OVERHEAD + 1 } as Blob), /limit/);
});

test("optional v2 recovery is bound to this file, retains normal unlock, and authenticates the wrapper", async () => {
  const { english } = await fixture();
  const data = await makeBackup(DEFAULT_USER_PREFERENCES, english.id);
  const recovery = newRecoveryKey();
  const file = await encryptedBackup(data, { phrase, enroll: recovery });
  const bytes = new Uint8Array(await file.arrayBuffer());
  assert.equal(bytes[4], 2);
  assert.equal(bytes.length, new TextEncoder().encode(JSON.stringify(data)).length + OVERHEAD);
  assert.equal((await file.text()).includes(recovery), false);
  assert.deepEqual(await decryptBackup(file, { recovery }), data);
  assert.deepEqual(await decryptBackup(file, phrase), data);
  await assert.rejects(decryptBackup(file, { recovery: newRecoveryKey() }), EncryptionError);
  await assert.rejects(decryptBackup(file, { recovery: "invalid" }), EncryptionError);
  await assert.rejects(
    decryptBackup(await encryptedBackup(data, phrase), { recovery }),
    EncryptionError,
  );
  for (const i of [36, 48, 95, 96]) {
    const tampered = bytes.slice();
    tampered[i] ^= 1;
    await assert.rejects(decryptBackup(new Blob([tampered]), { recovery }), EncryptionError);
  }
  bytes[54] ^= 1;
  await assert.rejects(decryptBackup(new Blob([bytes]), phrase), EncryptionError);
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
