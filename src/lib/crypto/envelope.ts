import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { WRAPPED_BYTES, recoverKey, wrapKey, type Credential } from "./recovery";

// v2 adds an authenticated recovery wrapper after the IV.
// v1: MRGN | version | purpose | KDF profile | cipher | salt | IV | ciphertext + tag
// The entire header and the external record identity are authenticated.
const MAGIC = new TextEncoder().encode("MRGN");
const encoder = new TextEncoder();
const HEADER = 36;
const SALT = 16;
export const OVERHEAD = HEADER + WRAPPED_BYTES + 16;
export const MIN_PASSPHRASE = 16;
export const MAX_PASSPHRASE = 256;
export type Context =
  { purpose: "file" } | { purpose: "sync" | "device"; owner: string; revision: number };
export type VaultKey = {
  key: CryptoKey;
  salt: Uint8Array<ArrayBuffer>;
  recordKeys?: Uint8Array;
  wrapped?: Uint8Array<ArrayBuffer>;
};

export class EncryptionError extends Error {}
const invalid = () =>
  new EncryptionError("Błędna fraza, uszkodzony plik lub nieobsługiwany format.");

export function isEncrypted(data: Uint8Array) {
  return MAGIC.every((byte, i) => byte === data[i]);
}

function prefix(context: Context, version: number) {
  return new Uint8Array([
    ...MAGIC,
    version,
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

export function hasRecoveryHeader(data: Uint8Array) {
  return isEncrypted(data) && data[4] === 2;
}

export function parseHeader(data: Uint8Array, context: Context) {
  const version = data[4];
  const size = HEADER + (version === 2 ? WRAPPED_BYTES : 0);
  if (
    (version !== 1 && version !== 2) ||
    data.length < size + 16 ||
    !prefix(context, version).every((byte, i) => data[i] === byte)
  )
    throw invalid();
  return {
    salt: data.slice(8, 24),
    wrapped: version === 2 ? data.slice(HEADER, size) : undefined,
    size,
  };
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
  credential: Credential,
  context: Context,
  data?: Uint8Array,
): Promise<VaultKey> {
  if (!globalThis.crypto?.subtle)
    throw new EncryptionError("Szyfrowanie wymaga HTTPS lub localhost.");
  const header = data ? parseHeader(data, context) : null;
  const salt = header?.salt ?? crypto.getRandomValues(new Uint8Array(SALT));
  const owner = context.purpose === "file" ? null : context.owner;
  const recovery = typeof credential !== "string" && "recovery" in credential;
  const enrollment = typeof credential !== "string" && "enroll" in credential;
  let wrapped = header?.wrapped;
  if (recovery && !wrapped)
    throw new EncryptionError("Ta wersja nie ma klucza odzyskiwania. Użyj frazy szyfrującej.");
  if (enrollment && wrapped)
    throw new EncryptionError("Dla tej kolekcji utworzono już klucz odzyskiwania.");
  let password: Uint8Array<ArrayBuffer> | undefined;
  let raw: Uint8Array | undefined;
  try {
    if (recovery) {
      try {
        raw = await recoverKey(credential.recovery, owner, salt, wrapped!);
      } catch {
        throw new EncryptionError("Nieprawidłowy klucz odzyskiwania lub uszkodzone dane.");
      }
    } else {
      const value = (
        typeof credential === "string" ? credential : credential.phrase
      ).normalize("NFC");
      if (value.length > MAX_PASSPHRASE || Array.from(value.trim()).length < MIN_PASSPHRASE)
        throw new EncryptionError("Użyj długiej, unikalnej frazy od 16 do 256 znaków.");
      password = encoder.encode(value);
      raw = await compute(password, salt);
    }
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
    if (enrollment) wrapped = await wrapKey(credential.enroll, owner, salt, bytes);
    return { key, salt, recordKeys, wrapped };
  } catch (cause) {
    if (cause instanceof EncryptionError) throw cause;
    throw new EncryptionError(
      "Nie udało się utworzyć klucza. Sprawdź obsługę WebAssembly i dostępną pamięć.",
    );
  } finally {
    password?.fill(0);
    raw?.fill(0);
  }
}

export async function seal(plain: Uint8Array<ArrayBuffer>, key: VaultKey, context: Context) {
  const header = new Uint8Array(HEADER + (key.wrapped ? WRAPPED_BYTES : 0));
  header.set(prefix(context, key.wrapped ? 2 : 1));
  if (key.wrapped) header.set(key.wrapped, HEADER);
  header.set(key.salt, 8);
  const iv = crypto.getRandomValues(header.subarray(24, HEADER));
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
  const output = new Uint8Array(header.length + ciphertext.byteLength);
  output.set(header);
  output.set(new Uint8Array(ciphertext), header.length);
  return output;
}

export async function unseal(data: Uint8Array<ArrayBuffer>, key: VaultKey, context: Context) {
  const { salt, size } = parseHeader(data, context);
  if (!salt.every((byte, i) => byte === key.salt[i])) throw invalid();
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: data.subarray(24, HEADER),
          additionalData: associatedData(data.subarray(0, size), context),
          tagLength: 128,
        },
        key.key,
        data.subarray(size),
      ),
    );
  } catch {
    throw invalid();
  }
}
