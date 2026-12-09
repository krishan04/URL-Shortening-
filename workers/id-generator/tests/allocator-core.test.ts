import { describe, it, expect } from "vitest";
import { decodeBase62 } from "@url-shortener/shared";
import { IdAllocatorCore, type StorageAdapter } from "../src/allocator-core.js";

function createMemoryStorage(): StorageAdapter & { backing: Map<string, unknown> } {
  const backing = new Map<string, unknown>();
  return {
    backing,
    async get<T>(key: string) {
      return backing.get(key) as T | undefined;
    },
    async put<T>(key: string, value: T) {
      backing.set(key, value);
    },
  };
}

describe("IdAllocatorCore", () => {
  it("allocates strictly monotonic IDs starting at 100000n with Base62 codes", async () => {
    const storage = createMemoryStorage();
    const allocator = new IdAllocatorCore(storage);

    const first = await allocator.nextId();
    const second = await allocator.nextId();

    expect(first.id).toBe("100000");
    expect(second.id).toBe("100001");
    expect(decodeBase62(first.shortCode)).toBe(100000n);
    expect(decodeBase62(second.shortCode)).toBe(100001n);
  });

  it("persists block ceilings across simulated restarts without collisions", async () => {
    const storage = createMemoryStorage();
    const firstInstance = new IdAllocatorCore(storage, { initialId: 100n, blockSize: 10n });

    const a = await firstInstance.nextId();
    const b = await firstInstance.nextId();
    expect(a.id).toBe("100");
    expect(b.id).toBe("101");

    // Simulated Durable Object restart resumes from persisted ceiling (110n)
    const restartedInstance = new IdAllocatorCore(storage, { initialId: 100n, blockSize: 10n });
    const c = await restartedInstance.nextId();
    expect(c.id).toBe("110");
  });

  it("handles concurrent allocations without duplicate IDs across block boundaries", async () => {
    const storage = createMemoryStorage();
    const allocator = new IdAllocatorCore(storage, { initialId: 1n, blockSize: 5n });

    const allocated = await Promise.all(Array.from({ length: 25 }, () => allocator.nextId()));
    const ids = new Set(allocated.map((item) => item.id));
    expect(ids.size).toBe(25);
  });

  it("allocates batches and enforces batch limits", async () => {
    const storage = createMemoryStorage();
    const allocator = new IdAllocatorCore(storage, { initialId: 500n, blockSize: 4n });

    const batch = await allocator.nextBatch(6);
    expect(batch.map((item) => item.id)).toEqual(["500", "501", "502", "503", "504", "505"]);

    await expect(allocator.nextBatch(0)).rejects.toThrow(RangeError);
    await expect(allocator.nextBatch(101)).rejects.toThrow(RangeError);
  });
});
