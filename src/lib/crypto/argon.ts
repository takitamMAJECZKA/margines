import { argon2id } from "hash-wasm";

// RFC 9106, second recommended profile. Never read cost parameters from a file.
export async function deriveBytes(password: Uint8Array, salt: Uint8Array) {
  try {
    return await argon2id({
      password,
      salt,
      memorySize: 65536,
      iterations: 3,
      parallelism: 4,
      hashLength: 32,
      outputType: "binary",
    });
  } finally {
    password.fill(0);
  }
}
