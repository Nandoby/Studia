import { describe, expect, it } from "vitest";
import { createMemoryStore } from "./memory.ts";

describe("stockage en mémoire (tests)", () => {
  it("lit un objet entier, dans la limite demandée", async () => {
    const store = createMemoryStore();
    store.put("a", new Uint8Array([1, 2, 3]));
    expect([...(await store.read("a", 3))]).toEqual([1, 2, 3]);
    await expect(store.read("a", 2)).rejects.toMatchObject({ status: 413 });
    await expect(store.read("absent", 10)).rejects.toMatchObject({ status: 404 });
  });
});
