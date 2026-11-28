import { StorageError, type ObjectStore } from "./store.ts";

/** Stockage en mémoire pour les tests : `put` joue le rôle de l'envoi par le navigateur. */
export interface MemoryStore extends ObjectStore {
  put(key: string, content: Uint8Array): void;
  keys(): string[];
}

export function createMemoryStore(): MemoryStore {
  const objects = new Map<string, Uint8Array>();
  return {
    put: (key, content) => void objects.set(key, content),
    keys: () => [...objects.keys()].sort(),
    presignPut: async (key, { mime }) => ({
      url: `https://storage.test/${key}?signature=test`,
      headers: { "content-type": mime },
    }),
    head: async (key) => {
      const object = objects.get(key);
      return object ? { bytes: object.byteLength } : null;
    },
    readStart: async (key, length) => {
      const object = objects.get(key);
      if (!object) throw new StorageError("read", 404);
      return object.subarray(0, length);
    },
    read: async (key, maxBytes) => {
      const object = objects.get(key);
      if (!object) throw new StorageError("read", 404);
      if (object.byteLength > maxBytes) throw new StorageError("read", 413);
      return object;
    },
    write: async (key, content) => void objects.set(key, content),
    copy: async (from, to) => {
      const object = objects.get(from);
      if (!object) throw new StorageError("copy", 404);
      objects.set(to, object);
    },
    delete: async (key) => void objects.delete(key),
  };
}
