import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

// v1: MRGN | version | purpose | KDF profile | cipher | salt | IV | ciphertext + tag
// The entire header and the external record identity are authenticated.
const MAGIC = new TextEncoder().encode("MRGN");
const encoder = new TextEncoder();
const HEADER = 36;
const SALT = 16;
export const OVERHEAD = HEADER + 16;
export const MIN_PASSPHRASE = 16;
export const MAX_PASSPHRASE = 256;
export type Context =
  { purpose: "file" } | { purpose: "sync" | "device"; owner: string; revision: number };
export type VaultKey = {
  key: CryptoKey;
  salt: Uint8Array<ArrayBuffer>;
  recordKeys?: Uint8Array;
};

export class EncryptionError extends Error {}
const invalid = () =>
  new EncryptionError("Błędna fraza, uszkodzony plik lub nieobsługiwany format.");

export function isEncrypted(data: Uint8Array) {
  return MAGIC.every((byte, i) => byte === data[i]);
}

function prefix(context: Context) {
  return new Uint8Array([
    ...MAGIC,
    1,
    context.purpose === "file" ? 1 : context.purpose === "sync" ? 2 : 3,
    1,
    1,
  ]);
}

function associatedData(header: Uint8Array, context: Context) {
  const identity =
    context.purpose === "file" ? "" : JSON.stringify([context.owner, context.revision]);
  return new Uint8Array([...header, ...encoder.encode(identity)]);
}

function readSalt(data: Uint8Array, context: Context) {
  if (data.length < OVERHEAD || !prefix(context).every((byte, i) => data[i] === byte))
    throw invalid();
  return data.slice(8, 24);
}

async function compute(password: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>) {
  if (typeof window === "undefined") {
    const { deriveBytes } = await import("./argon");
    return deriveBytes(password, salt);
  }
  const worker = new Worker(new URL("./derive.worker.ts", import.meta.url));
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      deadline = setTimeout(() => reject(new Error("KDF timeout")), 45000);
      worker.onmessage = ({ data }) =>
        data instanceof Uint8Array && data.length === 32
          ? resolve(data)
          : reject(new Error("KDF"));
      worker.onerror = () => reject(new Error("KDF"));
      worker.onmessageerror = () => reject(new Error("KDF"));
      worker.postMessage({ password, salt });
    });
  } finally {
    clearTimeout(deadline);
    worker.terminate();
  }
}

export async function unlockKey(
  passphrase: string,
  context: Context,
  data?: Uint8Array,
): Promise<VaultKey> {
  const value = passphrase.normalize("NFC");
  if (value.length > MAX_PASSPHRASE || Array.from(value.trim()).length < MIN_PASSPHRASE) {
    throw new EncryptionError("Użyj długiej, unikalnej frazy od 16 do 256 znaków.");
  }
  if (!globalThis.crypto?.subtle)
    throw new EncryptionError("Szyfrowanie wymaga HTTPS lub localhost.");
  const salt = data ? readSalt(data, context) : crypto.getRandomValues(new Uint8Array(SALT));
  const password = encoder.encode(value);
  let raw: Uint8Array | undefined;
  try {
    raw = await compute(password, salt);
    if (!(raw.buffer instanceof ArrayBuffer)) throw new Error("Invalid key material");
    const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, [
      "encrypt",
      "decrypt",
    ]);
    const recordKeys =
      context.purpose === "file"
        ? undefined
        : hkdf(
            sha256,
            bytes,
            salt,
            encoder.encode("margines:records:v1:" + context.owner),
            64,
          );
    return { key, salt, recordKeys };
  } catch {
    throw new EncryptionError(
      "Nie udało się utworzyć klucza. Sprawdź obsługę WebAssembly i dostępną pamięć.",
    );
  } finally {
    password.fill(0);
    raw?.fill(0);
  }
}

export async function seal(plain: Uint8Array<ArrayBuffer>, key: VaultKey, context: Context) {
  const header = new Uint8Array(HEADER);
  header.set(prefix(context));
  header.set(key.salt, 8);
  const iv = crypto.getRandomValues(header.subarray(24));
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: associatedData(header, context),
      tagLength: 128,
    },
    key.key,
    plain,
  );
  const output = new Uint8Array(HEADER + ciphertext.byteLength);
  output.set(header);
  output.set(new Uint8Array(ciphertext), HEADER);
  return output;
}

export async function unseal(data: Uint8Array<ArrayBuffer>, key: VaultKey, context: Context) {
  const salt = readSalt(data, context);
  if (!salt.every((byte, i) => byte === key.salt[i])) throw invalid();
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: data.subarray(24, HEADER),
          additionalData: associatedData(data.subarray(0, HEADER), context),
          tagLength: 128,
        },
        key.key,
        data.subarray(HEADER),
      ),
    );
  } catch {
    throw invalid();
  }
}
