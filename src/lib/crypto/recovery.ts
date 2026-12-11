// v2 adds a second way to open the same collection. Only the authenticated
// wrapper travels with a snapshot. The user keeps the random wrapping key.
export type Credential = string | { recovery: string } | { phrase: string; enroll: string };
export const WRAPPED_BYTES = 60; // AES-GCM IV + 32 bytes of key material + tag

function format(bytes: Uint8Array) {
  return (
    "MGR2-" +
    btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "")
  );
}

export function newRecoveryKey() {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  try {
    return format(raw);
  } finally {
    raw.fill(0);
  }
}

async function wrappingKey(input: string) {
  const code = input.trim();
  if (!/^MGR2-[a-zA-Z0-9_-]{43}$/.test(code)) throw new Error("Invalid recovery key");
  const raw = Uint8Array.from(
    atob(code.slice(5).replaceAll("-", "+").replaceAll("_", "/") + "="),
    (c) => c.charCodeAt(0),
  );
  try {
    if (format(raw) !== code) throw new Error("Invalid recovery key");
    return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  } finally {
    raw.fill(0);
  }
}

function binding(owner: string | null, salt: Uint8Array) {
  return new TextEncoder().encode(
    JSON.stringify(["margines:recovery:v2", owner, Array.from(salt)]),
  );
}

export async function wrapKey(
  code: string,
  owner: string | null,
  salt: Uint8Array,
  material: Uint8Array<ArrayBuffer>,
) {
  const key = await wrappingKey(code);
  const wrapped = new Uint8Array(WRAPPED_BYTES);
  const iv = crypto.getRandomValues(wrapped.subarray(0, 12));
  wrapped.set(
    new Uint8Array(
      await crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv,
          additionalData: binding(owner, salt),
          tagLength: 128,
        },
        key,
        material,
      ),
    ),
    12,
  );
  return wrapped;
}

export async function recoverKey(
  code: string,
  owner: string | null,
  salt: Uint8Array,
  wrapped: Uint8Array<ArrayBuffer>,
) {
  const key = await wrappingKey(code);
  return new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: wrapped.subarray(0, 12),
        additionalData: binding(owner, salt),
        tagLength: 128,
      },
      key,
      wrapped.subarray(12),
    ),
  );
}
