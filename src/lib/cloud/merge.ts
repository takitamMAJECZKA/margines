import { validateBackup, BackupError, type Backup } from "@/db/backup";

export class SyncConflict extends Error {
  constructor() {
    super("Na dwóch urządzeniach zmieniono te same dane. Wybierz wersję w ustawieniach.");
  }
}

function equal(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Snapshots are validated first, which normalizes field order. Ignore export
// timestamps and per-device navigation. IndexedDB returns records by primary key.
export function sameCollection(a: Backup, b: Backup) {
  return equal(
    { ...a, exportedAt: 0, selectedDictionaryId: null },
    { ...b, exportedAt: 0, selectedDictionaryId: null },
  );
}

function choose<T>(base: T, local: T, remote: T): T {
  if (equal(local, remote) || equal(base, remote)) return local;
  if (equal(base, local)) return remote;
  throw new SyncConflict();
}

function mergeRows<T extends { id: string }>(
  base: T[],
  local: T[],
  remote: T[],
  combine?: (b: T, l: T, r: T) => T,
) {
  const index = (items: T[]) => new Map(items.map((item) => [item.id, item]));
  const [b, l, r] = [index(base), index(local), index(remote)];
  const result: T[] = [];
  for (const id of [...new Set([...b.keys(), ...l.keys(), ...r.keys()])].sort()) {
    const before = b.get(id),
      left = l.get(id),
      right = r.get(id);
    // Two independent reviews may have the same timestamp and fields except
    // the event id. Reconcile progress from actual history in that case.
    if (
      combine &&
      before &&
      left &&
      right &&
      !equal(before, left) &&
      !equal(before, right) &&
      !equal(left, right)
    ) {
      result.push(combine(before, left, right));
      continue;
    }
    const selected = choose(before, left, right);
    if (selected) result.push(selected);
  }
  return result;
}

type Word = Backup["words"][number];
function content(word: Word) {
  const copy: Partial<Word> = { ...word };
  for (const key of [
    "updatedAt",
    "reviewCount",
    "lastReviewId",
    "lastReviewKnown",
    "lastReviewedAt",
    "knowledgeScore",
    "lastDailyReviewAt",
    "lastAppearedAt",
  ] as const)
    delete copy[key];
  return copy;
}

export function mergeCollections(base: Backup, local: Backup, remote: Backup): Backup {
  const reviews = mergeRows(base.reviews, local.reviews, remote.reviews);
  const known = new Set(base.reviews.map((item) => item.id));
  const removed = new Set(base.reviews.map((item) => item.id));
  const added = new Map<string, Backup["reviews"]>();
  for (const event of reviews) {
    removed.delete(event.id);
    if (known.has(event.id)) continue;
    const items = added.get(event.wordId) ?? [];
    items.push(event);
    added.set(event.wordId, items);
  }
  const undone = new Set(
    base.reviews.filter((item) => removed.has(item.id)).map((item) => item.wordId),
  );
  const words = mergeRows(base.words, local.words, remote.words, (b, l, r) => {
    if (undone.has(b.id)) throw new SyncConflict();
    const events = (added.get(b.id) ?? []).sort(
      (a, b) => a.reviewedAt - b.reviewedAt || a.id.localeCompare(b.id),
    );
    const text = choose(content(b), content(l), content(r));
    const result = {
      ...b,
      ...text,
      updatedAt: Math.max(l.updatedAt, r.updatedAt),
      lastAppearedAt: Math.max(l.lastAppearedAt ?? 0, r.lastAppearedAt ?? 0) || null,
    };
    for (const event of events) {
      result.lastReviewedAt = event.reviewedAt;
      result.lastReviewKnown = event.known;
      result.lastReviewId = event.id;
      result.reviewCount++;
      if (event.mode === "daily") {
        result.lastDailyReviewAt = event.reviewedAt;
        result.knowledgeScore = Math.max(
          0,
          Math.min(5, result.knowledgeScore + (event.known ? 1 : -1)),
        );
      }
    }
    return result;
  });
  const preferences = { ...base.preferences };
  for (const key of Object.keys(preferences) as (keyof typeof preferences)[]) {
    Object.assign(preferences, {
      [key]: choose(base.preferences[key], local.preferences[key], remote.preferences[key]),
    });
  }
  try {
    // Reject name collisions, stale foreign keys and partial deletes.
    return validateBackup(
      {
        ...base,
        exportedAt: Date.now(),
        selectedDictionaryId: null,
        dictionaries: mergeRows(base.dictionaries, local.dictionaries, remote.dictionaries),
        sets: mergeRows(base.sets, local.sets, remote.sets),
        setWords: mergeRows(base.setWords, local.setWords, remote.setWords),
        words,
        reviews,
        preferences,
      },
      true,
    );
  } catch (error) {
    if (error instanceof BackupError) throw new SyncConflict();
    throw error;
  }
}
