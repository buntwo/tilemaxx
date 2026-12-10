import type {
  ActualReviewScores,
  RefillBaseline,
  ReviewSearchResult,
} from "../shared/review-luck";

const MAX_RECORDS = 768;
const STORE = "draws";

type CacheEntry =
  | { touched: number; baseline: RefillBaseline }
  | { touched: number; actual: ActualReviewScores };

export function openReviewDrawCache(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(undefined);
    const request = indexedDB.open("tilemaxx-review-draws", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(STORE).createIndex("touched", "touched");
    request.onerror = request.onblocked = () => resolve(undefined);
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

export type ReviewCacheKeys = { baseline: string; actual?: string };

export async function readReviewDrawCache(
  db: IDBDatabase | undefined,
  keys: ReviewCacheKeys,
): Promise<ReviewSearchResult> {
  if (!db) return {};
  try {
    const store = db.transaction(STORE).objectStore(STORE);
    const get = (key?: string) =>
      new Promise<CacheEntry | undefined>((resolve, reject) => {
        if (!key) return resolve(undefined);
        const request = store.get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const [baseline, actual] = await Promise.all([
      get(keys.baseline),
      get(keys.actual),
    ]);
    return {
      baseline:
        baseline && "baseline" in baseline ? baseline.baseline : undefined,
      actual: actual && "actual" in actual ? actual.actual : undefined,
    };
  } catch {
    return {};
  }
}

export async function writeReviewDrawCache(
  db: IDBDatabase | undefined,
  keys: ReviewCacheKeys,
  { baseline, actual }: ReviewSearchResult,
) {
  if (!db || (!baseline && !actual)) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readwrite");
      const store = transaction.objectStore(STORE);
      const touched = Date.now();
      if (baseline)
        store.put({ touched, baseline } satisfies CacheEntry, keys.baseline);
      if (actual && keys.actual)
        store.put({ touched, actual } satisfies CacheEntry, keys.actual);
      const count = store.count();
      count.onsuccess = () => {
        let excess = count.result - MAX_RECORDS;
        if (excess <= 0) return;
        const oldest = store.index("touched").openCursor();
        oldest.onsuccess = () => {
          const cursor = oldest.result;
          if (!cursor || excess-- <= 0) return;
          cursor.delete();
          cursor.continue();
        };
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () =>
        reject(transaction.error);
    });
  } catch {
    // Private browsing and storage quotas can prevent persistence.
  }
}
