import type { Credential } from "@/lib/crypto/recovery";
import { protectRecords } from "./account-records";
import { MarginesDatabase } from "./index";
import {
  CHECKPOINT,
  PRIVATE_RECORDS,
  makeBackup,
  replaceCollection,
  validateBackup,
  type Backup,
} from "./backup";
import { decodeCollection } from "./encrypted-backup";
import { CloudError, transport } from "@/lib/cloud/client";
import { mergeCollections, sameCollection, SyncConflict } from "@/lib/cloud/merge";
import { CLOUD_LIMIT, vaultRecord, type VaultRecord } from "@/lib/cloud/protocol";
import {
  seal,
  unseal,
  unlockKey,
  hasRecoveryHeader,
  parseHeader,
  type VaultKey,
} from "@/lib/crypto/envelope";
import {
  readUserPreferences,
  replaceUserPreferences,
  type UserPreferences,
} from "@/lib/user-preferences";

type Transport = typeof transport;
type RecordWithPayload = VaultRecord & { payload: string };
type Checkpoint = { row: RecordWithPayload; data: Backup };
export type Resolution = "local" | "remote";
export class LocalChange extends Error {}
export class AccountInUse extends Error {}
const SEALED = "sealed-working-copy-v1";

// Keep a second tab from reopening or writing the local database while
// another active tab is sealing it. The browser releases the lock on unload.
async function reserveAccount(owner: string): Promise<() => void> {
  if (typeof window === "undefined") return () => {};
  if (!navigator.locks)
    throw new AccountInUse(
      "Synchronizacja wymaga obsługi Web Locks. Użyj nowszej przeglądarki i HTTPS.",
    );
  return new Promise((resolve, reject) => {
    void navigator.locks
      .request("margines:" + owner, { ifAvailable: true }, (lock) => {
        if (!lock)
          throw new AccountInUse(
            "Konto jest otwarte w innej karcie. Zablokuj je tam i spróbuj ponownie.",
          );
        return new Promise<void>((release) => resolve(release));
      })
      .catch(reject);
  });
}

function context(owner: string, revision: number) {
  return { purpose: "sync", owner, revision } as const;
}

function encode(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}
const decode = (payload: string) => Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));

function withPayload(row: VaultRecord | null): RecordWithPayload {
  if (!row?.payload) throw new CloudError(409);
  return { ...row, payload: row.payload };
}

async function decrypt(
  row: RecordWithPayload,
  owner: string,
  key: VaultKey,
): Promise<Checkpoint> {
  const data = decodeCollection(
    await unseal(decode(row.payload), key, context(owner, row.revision)),
    true,
  );
  return { row, data };
}

async function publish(
  api: Transport,
  owner: string,
  key: VaultKey,
  expected: number,
  data: Backup,
): Promise<Checkpoint> {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  try {
    if (bytes.length > CLOUD_LIMIT) throw new CloudError(413);
    const revision = expected + 1;
    const payload = encode(await seal(bytes, key, context(owner, revision)));
    await api.write(owner, expected, payload);
    return { row: { revision, payload, updatedAt: new Date().toISOString() }, data };
  } finally {
    bytes.fill(0);
  }
}

async function readCheckpoint(store: MarginesDatabase) {
  const meta = await store.meta.get(CHECKPOINT);
  return meta ? withPayload(vaultRecord.parse(JSON.parse(String(meta.value)))) : null;
}

function recordCheckpoint(store: MarginesDatabase, row: RecordWithPayload) {
  return store.meta.put({ key: CHECKPOINT, value: JSON.stringify(row) });
}

export async function openAccount(options: {
  owner: string;
  passphrase: Credential;
  initial?: Backup;
  offline?: boolean;
  api?: Transport;
}) {
  const { owner, passphrase, initial, offline, api = transport } = options;
  const store = new MarginesDatabase("margines-account:" + owner);
  const records = protectRecords(store, owner);
  const releaseLock = await reserveAccount(owner);
  function release() {
    records.destroy();
    releaseLock();
  }
  try {
    const cached = await readCheckpoint(store);
    if (!cached && offline) throw new CloudError(0);
    if (cached && initial) throw new CloudError(409);
    const row = cached ?? (initial ? null : withPayload(await api.read(owner, true)));
    const enroll = typeof passphrase !== "string" && "enroll" in passphrase;
    const recovery = typeof passphrase !== "string" && "recovery" in passphrase;
    if (enroll && offline) throw new CloudError(0);
    // Another device may already have enabled recovery while this one was offline.
    // Keep the older local checkpoint as the merge base for any pending edits.
    const source =
      recovery && cached && !offline && !hasRecoveryHeader(decode(cached.payload))
        ? withPayload(await api.read(owner, true))
        : row;
    const key = await unlockKey(
      passphrase,
      context(owner, source?.revision ?? 1),
      source ? decode(source.payload) : undefined,
    );
    if (source && source !== row) {
      if (source.revision < row!.revision) throw new CloudError(409);
      await decrypt(source, owner, key);
    }
    let checkpoint: Checkpoint;
    if (row) checkpoint = await decrypt(row, owner, key);
    else if (initial)
      checkpoint = await publish(api, owner, key, 0, validateBackup(initial, true));
    else throw new CloudError(409);

    records.unlock(key.recordKeys);
    const frozen = await store.meta.get(SEALED);
    if (cached && !frozen && !(await store.meta.get(PRIVATE_RECORDS))) {
      // Older versions could leave unsent edits in an unsealed working set.
      // Migrate those records atomically instead of replacing them with the cloud copy.
      await records.upgrade(async () => {
        await store.transaction("rw", store.tables, async () => {
          const local = await makeBackup(readUserPreferences(store.name), null, store, true);
          await replaceCollection(store, local);
          await recordCheckpoint(store, cached);
        });
      });
    }
    if (!cached || frozen) {
      const current =
        frozen && frozen.value !== "checkpoint"
          ? decodeCollection(
              await unseal(decode(String(frozen.value)), key, {
                ...context(owner, checkpoint.row.revision),
                purpose: "device",
              }),
              true,
            )
          : checkpoint.data;
      await store.transaction("rw", store.tables, async () => {
        if (
          (!cached && (await store.meta.get(CHECKPOINT))) ||
          (await store.dictionaries.count())
        )
          throw new LocalChange();
        await replaceCollection(store, current);
        await recordCheckpoint(store, checkpoint.row);
      });
      replaceUserPreferences(current.preferences, store.name);
    }
    if (enroll && row) {
      // Authenticate the previous snapshot before publishing a wrapper. CAS prevents
      // replacing an unobserved edit or a concurrent enrollment on another device.
      checkpoint = await publish(api, owner, key, row.revision, checkpoint.data);
      await recordCheckpoint(store, checkpoint.row);
    }
    return new SyncSession(store, owner, key, checkpoint, api, release);
  } catch (error) {
    store.close();
    release();
    throw error;
  }
}

export class SyncSession {
  private conflict?: { local: Backup; remote: Checkpoint };
  private working = false;
  private stopped = false;
  constructor(
    readonly store: MarginesDatabase,
    readonly owner: string,
    private key: VaultKey,
    private base: Checkpoint,
    private api: Transport,
    private release: () => void,
  ) {}
  get revision() {
    return this.base.row.revision;
  }
  get conflictDetails() {
    if (!this.conflict) return null;
    return {
      local: this.conflict.local.words.length,
      remote: this.conflict.remote.data.words.length,
    };
  }
  async lock() {
    if (this.stopped) throw new LocalChange();
    this.stopped = true;
    try {
      const data = await this.snapshot();
      let value = "checkpoint";
      if (!sameCollection(data, this.base.data)) {
        const plain = new TextEncoder().encode(JSON.stringify(data));
        try {
          value = encode(
            await seal(plain, this.key, {
              ...context(this.owner, this.revision),
              purpose: "device",
            }),
          );
        } finally {
          plain.fill(0);
        }
      }
      await this.store.transaction("rw", this.store.tables, async () => {
        const checkpoint = await readCheckpoint(this.store);
        if (
          checkpoint?.revision !== this.revision ||
          !sameCollection(data, await this.snapshot())
        )
          throw new LocalChange();
        await Promise.all(
          this.store.tables.filter((t) => t.name !== "meta").map((t) => t.clear()),
        );
        await this.store.meta.put({ key: SEALED, value });
      });
      this.store.close();
      this.release();
    } catch (error) {
      this.stopped = false;
      throw error;
    }
  }
  private snapshot() {
    return makeBackup(readUserPreferences(this.store.name), null, this.store, true);
  }

  async synchronize(resolution?: Resolution): Promise<UserPreferences> {
    if (this.working || this.stopped) throw new LocalChange();
    this.working = true;
    try {
      const latest = await readCheckpoint(this.store);
      if (!latest || latest.revision < this.revision) throw new CloudError(409);
      if (latest.revision !== this.revision)
        this.base = await decrypt(latest, this.owner, this.key);
      const local = await this.snapshot();
      const changed = !sameCollection(local, this.base.data);
      const head = await this.api.read(this.owner, false);
      if (!head || head.revision < this.revision) throw new CloudError(409);
      let remote = this.base;
      if (head.revision > this.revision) {
        const row = withPayload(await this.api.read(this.owner, true));
        if (row.revision < head.revision) throw new CloudError(409);
        remote = await decrypt(row, this.owner, this.key);
        // Only propagate a wrapper that was authenticated as part of this snapshot.
        const { wrapped } = parseHeader(
          decode(row.payload),
          context(this.owner, row.revision),
        );
        if (wrapped) this.key.wrapped = wrapped;
        else if (this.key.wrapped) throw new CloudError(409);
      }
      let next: Backup;
      if (
        resolution &&
        this.conflict &&
        this.conflict.remote.row.revision === remote.row.revision &&
        sameCollection(this.conflict.local, local)
      ) {
        next = resolution === "local" ? local : remote.data;
      } else if (!changed) {
        next = remote.data;
      } else if (remote === this.base || sameCollection(local, remote.data)) {
        next = local;
      } else {
        try {
          next = mergeCollections(this.base.data, local, remote.data);
        } catch (error) {
          if (error instanceof SyncConflict) this.conflict = { local, remote };
          throw error;
        }
      }
      if (this.stopped) throw new LocalChange();
      const final = sameCollection(next, remote.data)
        ? remote
        : await publish(this.api, this.owner, this.key, remote.row.revision, next);

      if (final !== this.base) {
        const replace = !sameCollection(local, final.data);
        // No network or Web Crypto inside this transaction. Recheck both the
        // working data and the checkpoint to avoid overwriting newer edits.
        await this.store.transaction("rw", this.store.tables, async () => {
          const checkpoint = await readCheckpoint(this.store);
          if (
            this.stopped ||
            checkpoint?.revision !== this.revision ||
            !sameCollection(local, await this.snapshot())
          )
            throw new LocalChange();
          if (replace) await replaceCollection(this.store, final.data);
          await recordCheckpoint(this.store, final.row);
        });
        if (replace) replaceUserPreferences(final.data.preferences, this.store.name);
        this.base = final;
      }
      this.conflict = undefined;
      return this.base.data.preferences;
    } finally {
      this.working = false;
    }
  }
}
