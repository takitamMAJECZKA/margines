import type { DBCore, DBCoreTable, DBCoreCursor } from "dexie";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import type { MarginesDatabase } from "./index";
import { EncryptionError } from "@/lib/crypto/envelope";

type Row = Record<string, unknown>;
const utf8 = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true });
const fields: Record<string, string[]> = {
  dictionaries: ["id", "createdAt", "sortOrder"],
  words: ["id", "dictionaryId", "createdAt", "normalizedWord"],
  reviews: ["id", "dictionaryId", "wordId", "reviewedAt"],
  sets: ["id", "dictionaryId", "createdAt"],
  setWords: ["id", "dictionaryId", "wordId", "setId", "createdAt"],
  lookups: ["key", "dictionaryId", "createdAt"],
};

function damaged() {
  return new EncryptionError(
    "Nie można odczytać lokalnych danych konta. Zachowaj bazę i sprawdź kopię.",
  );
}

// Encrypt below Dexie's cache, change tracking, and hooks. Only the indexes
// used by our queries stay outside the ciphertext and are bound to its tag.
// Synchronous AEAD keeps IDB transactions alive, including cursor callbacks.
export function protectRecords(db: MarginesDatabase, owner: string) {
  let keys: Uint8Array | undefined;
  let upgrading = false;
  function secret() {
    if (!keys) throw damaged();
    return keys;
  }
  db.indexToken = (purpose, value) =>
    bytesToHex(
      hmac(sha256, secret().subarray(32), utf8.encode(JSON.stringify([purpose, value]))),
    );

  function protect(table: DBCoreTable): DBCoreTable {
    const name = table.name;
    // The bootstrap metadata consists of already sealed snapshots, timestamps
    // and version markers. It must remain accessible before deriving the key.
    if (name === "meta") return table;
    if (!fields[name]) throw damaged();
    const aad = (row: Row) =>
      utf8.encode(
        JSON.stringify([
          "margines-row",
          1,
          owner,
          name,
          ...fields[name].map((key) => row[key]),
        ]),
      );
    function encrypt(row: Row) {
      const index: Row = {};
      for (const field of fields[name]) index[field] = row[field];
      if (name === "words")
        index.normalizedWord = db.indexToken("word", String(row.normalizedWord));
      const nonce = crypto.getRandomValues(new Uint8Array(24));
      const plain = utf8.encode(JSON.stringify(row));
      try {
        const ciphertext = xchacha20poly1305(
          secret().subarray(0, 32),
          nonce,
          aad(index),
        ).encrypt(plain);
        return { ...index, nonce, ciphertext };
      } finally {
        plain.fill(0);
      }
    }
    function decrypt(row: Row | undefined) {
      if (row === undefined) return undefined;
      if (upgrading && !("ciphertext" in row)) return row;
      const { nonce, ciphertext } = row;
      if (
        !(nonce instanceof Uint8Array) ||
        nonce.length !== 24 ||
        !(ciphertext instanceof Uint8Array)
      )
        throw damaged();
      let bytes: Uint8Array | undefined;
      try {
        bytes = xchacha20poly1305(secret().subarray(0, 32), nonce, aad(row)).decrypt(
          ciphertext,
        );
        return JSON.parse(decode.decode(bytes));
      } catch {
        throw damaged();
      } finally {
        bytes?.fill(0);
      }
    }
    function cursorView(cursor: DBCoreCursor): DBCoreCursor {
      return new Proxy(cursor, {
        get(target, property) {
          if (property === "value") return decrypt(target.value);
          if (property === "next") return () => target.next().then(cursorView);
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    }
    return {
      ...table,
      mutate(request) {
        if (request.type !== "add" && request.type !== "put") return table.mutate(request);
        return table.mutate({ ...request, values: request.values.map(encrypt) });
      },
      get: (request) => table.get(request).then(decrypt),
      getMany: (request) => table.getMany(request).then((rows) => rows.map(decrypt)),
      query: (request) =>
        table
          .query(request)
          .then((response) =>
            request.values === false ? response : { result: response.result.map(decrypt) },
          ),
      openCursor: (request) =>
        table
          .openCursor(request)
          .then((cursor) =>
            cursor && request.values !== false ? cursorView(cursor) : cursor,
          ),
    };
  }
  db.use({
    stack: "dbcore",
    level: -10,
    name: "account-records",
    create: (core: DBCore) => ({
      ...core,
      table: (name: string) => protect(core.table(name)),
    }),
  });
  return {
    unlock(bytes: Uint8Array | undefined) {
      if (!bytes || bytes.length !== 64) throw damaged();
      keys = bytes;
    },
    async upgrade(task: () => Promise<void>) {
      upgrading = true;
      try {
        await task();
      } finally {
        upgrading = false;
      }
    },
    destroy() {
      keys?.fill(0);
      keys = undefined;
    },
  };
}
