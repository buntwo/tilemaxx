import { parseWords } from "../shared/lexicon";
import {
  decodeProfileVocabulary,
  profileDictionaryRevision,
  profileVocabularyUrl,
  readPackedProfileVocabulary,
  type EnglishProfileVocabulary,
  type ProfileDictionary,
} from "../shared/profile-vocabulary";
import {
  dictionaryUrl,
  loadWordList,
  vocabularyStorage,
} from "./word-list-cache";

const revisions = new WeakMap<readonly string[], string>();
const pending = new Map<string, Promise<EnglishProfileVocabulary>>();
const preparing = new Map<string, { text: string; ready: Promise<void> }>();

async function fetchVocabulary<T>(
  dictionary: ProfileDictionary,
  url: string,
  read: (bytes: Uint8Array) => T,
  storage: typeof vocabularyStorage,
  preparation?: { online: boolean },
): Promise<T> {
  const previous = await storage.get(dictionary.id).catch(() => undefined);
  let cached: { value: T } | undefined;
  if (previous?.key === url) {
    try {
      cached = { value: read(new Uint8Array(previous.bytes)) };
    } catch {
      // An invalid cache entry can be replaced when the server is reachable.
    }
  }
  if (cached && (preparation || globalThis.navigator?.onLine === false))
    return cached.value;
  const downloadMessage = "Connect to Tilemaxx to download this game's playing style vocabulary.";
  if (preparation?.online === false) throw new Error(downloadMessage);
  let response: Response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      headers:
        cached && previous?.etag
          ? { "If-None-Match": previous.etag }
          : undefined,
    });
  } catch (error) {
    if (cached) return cached.value;
    throw new Error(downloadMessage, { cause: error });
  }
  if (response.status === 304 && cached) return cached.value;
  if (response.status === 409) {
    await loadWordList(dictionaryUrl(dictionary.id), { refresh: true }).catch(
      () => undefined,
    );
    throw new Error(
      "This word list changed. Reload Tilemaxx and find moves again.",
    );
  }
  if (!response.ok) {
    if (cached) return cached.value;
    throw new Error("Could not load this game's playing style vocabulary.");
  }
  const bytes = await response.arrayBuffer();
  const vocabulary = read(new Uint8Array(bytes));
  await storage
    .put(dictionary.id, {
      key: url,
      etag: response.headers.get("ETag") ?? undefined,
      bytes,
    })
    .catch((error: unknown) => {
      if (preparation)
        throw new Error(
          "Playing style vocabulary could not be stored on this device. Free some browser storage and retry.",
          { cause: error },
        );
    });
  return vocabulary;
}

export function fetchProfileVocabulary(
  dictionary: ProfileDictionary,
  url: string,
  storage = vocabularyStorage,
) {
  return fetchVocabulary(dictionary, url,
    (bytes) => decodeProfileVocabulary(bytes, dictionary.words), storage);
}

export function prepareOfflineVocabulary(id: string, text: string, online: boolean) {
  const existing = preparing.get(id);
  if (online && existing?.text === text) return existing.ready;
  const words = parseWords(text);
  const url = profileVocabularyUrl(id, profileDictionaryRevision(words));
  const ready = fetchVocabulary({ id, words }, url, (bytes) => {
    const entry = readPackedProfileVocabulary(bytes, words);
    for (let index = 0; index < words.length; index++) entry(index);
  }, vocabularyStorage, { online });
  if (!online) return ready;
  preparing.set(id, { text, ready });
  const clear = () => {
    if (preparing.get(id)?.ready === ready) preparing.delete(id);
  };
  void ready.then(clear, clear);
  return ready;
}

export function loadDictionaryVocabulary(dictionary: ProfileDictionary) {
  let revision = revisions.get(dictionary.words);
  if (revision === undefined) {
    revision = profileDictionaryRevision(dictionary.words);
    revisions.set(dictionary.words, revision);
  }
  const url = profileVocabularyUrl(dictionary.id, revision);
  const existing = pending.get(url);
  if (existing) return existing;
  const load = fetchProfileVocabulary(dictionary, url).catch((error) => {
    pending.delete(url);
    throw error;
  });
  pending.set(url, load);
  if (pending.size > 4) pending.delete(pending.keys().next().value!);
  return load;
}
