import {
  BackupError,
  MAX_BACKUP_SIZE,
  readBackup,
  validateBackup,
  type Backup,
} from "./backup";
import type { Credential } from "@/lib/crypto/recovery";
import { OVERHEAD, isEncrypted, seal, unseal, unlockKey } from "@/lib/crypto/envelope";

const fileContext = { purpose: "file" } as const;

export function decodeCollection(bytes: Uint8Array, allowEmpty = false) {
  try {
    return validateBackup(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
      allowEmpty,
    );
  } catch {
    throw new BackupError("Nie można odczytać danych z kopii Marginesu.");
  } finally {
    bytes.fill(0);
  }
}

export async function encryptedBackup(data: Backup, passphrase: Credential) {
  const bytes = new TextEncoder().encode(JSON.stringify(validateBackup(data)));
  if (bytes.length > MAX_BACKUP_SIZE) throw new BackupError("Kopia przekracza limit 32 MB.");
  try {
    const key = await unlockKey(passphrase, fileContext);
    return new Blob([await seal(bytes, key, fileContext)], {
      type: "application/octet-stream",
    });
  } finally {
    bytes.fill(0);
  }
}

export async function inspectFile(file: Blob) {
  if (file.size > MAX_BACKUP_SIZE + OVERHEAD)
    throw new BackupError("Plik przekracza limit 32 MB.");
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return isEncrypted(signature) ? null : readBackup(file);
}

export async function decryptBackup(file: Blob, passphrase: Credential) {
  if (file.size > MAX_BACKUP_SIZE + OVERHEAD)
    throw new BackupError("Plik przekracza limit 32 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const key = await unlockKey(passphrase, fileContext, bytes);
  const plaintext = await unseal(bytes, key, fileContext);
  if (plaintext.byteLength > MAX_BACKUP_SIZE) {
    plaintext.fill(0);
    throw new BackupError("Kopia przekracza limit 32 MB.");
  }
  return decodeCollection(plaintext);
}
