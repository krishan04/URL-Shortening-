import { encodeBase62, type AllocatedId } from "@url-shortener/shared";

export interface StorageAdapter {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
}

export interface IdAllocatorOptions {
  initialId?: bigint;
  blockSize?: bigint;
}

const CEILING_KEY = "ceiling";
export const DEFAULT_INITIAL_ID = 100000n;
export const DEFAULT_BLOCK_SIZE = 1000n;
export const MAX_BATCH_SIZE = 100;

/**
 * Monotonic, collision-free BigInt ID allocator using durable block pre-allocation.
 *
 * Persisting only block ceilings (`current + blockSize`) avoids a storage write on
 * every single ID request while guaranteeing uniqueness across restarts or evictions
 * (unallocated IDs inside an abandoned block are skipped safely).
 */
export class IdAllocatorCore {
  private current = 0n;
  private ceiling = 0n;
  private refillPromise: Promise<void> | null = null;

  private readonly initialId: bigint;
  private readonly blockSize: bigint;

  constructor(
    private readonly storage: StorageAdapter,
    options: IdAllocatorOptions = {}
  ) {
    this.initialId = options.initialId ?? DEFAULT_INITIAL_ID;
    this.blockSize = options.blockSize ?? DEFAULT_BLOCK_SIZE;
    if (this.initialId < 0n) {
      throw new RangeError("initialId must be non-negative");
    }
    if (this.blockSize <= 0n) {
      throw new RangeError("blockSize must be positive");
    }
  }

  private async ensureCapacity(needed: number): Promise<void> {
    while (this.current + BigInt(needed) > this.ceiling) {
      if (!this.refillPromise) {
        this.refillPromise = this.refillBlock(BigInt(needed)).finally(() => {
          this.refillPromise = null;
        });
      }
      await this.refillPromise;
    }
  }

  private async refillBlock(minNeeded: bigint): Promise<void> {
    const stored = await this.storage.get<string>(CEILING_KEY);
    const base = stored !== undefined ? BigInt(stored) : this.initialId;
    const increment = minNeeded > this.blockSize ? minNeeded : this.blockSize;
    const nextCeiling = base + increment;

    await this.storage.put(CEILING_KEY, nextCeiling.toString());
    this.current = base;
    this.ceiling = nextCeiling;
  }

  async nextId(): Promise<AllocatedId> {
    const [allocated] = await this.nextBatch(1);
    return allocated!;
  }

  async nextBatch(count: number): Promise<AllocatedId[]> {
    if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH_SIZE) {
      throw new RangeError(`Batch count must be an integer between 1 and ${MAX_BATCH_SIZE}`);
    }

    await this.ensureCapacity(count);

    const results: AllocatedId[] = [];
    for (let i = 0; i < count; i++) {
      const value = this.current;
      this.current += 1n;
      results.push({
        id: value.toString(),
        shortCode: encodeBase62(value),
      });
    }
    return results;
  }
}
